// HTTP handlers shared by the Supabase Edge Functions and the local demo server.

import type { AuthUser, Row, Store } from './store.ts';
import { sha256Hex } from './crypto.ts';
import { signQr, verifyQr, QrError } from './qr.ts';
import { verifyWebhook } from './webhook.ts';
import { getAdapter, AdapterError } from './adapters.ts';

export interface Ctx {
  store: Store;
  qrSecret: string;
  now: () => Date;
  /** Signed-in driver, or null. */
  getUser: (req: Request) => Promise<AuthUser | null>;
  /** Demo only: lets the app confirm a booking without a real payment. */
  testPayments?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const fail = (status: number, error: string) => json(status, { error });

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const v = await req.json();
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function dbError(e: unknown): Response {
  const msg = e instanceof Error ? e.message : String(e);
  const code = msg.match(/^[A-Z_]{4,}/)?.[0];
  return code ? fail(400, code) : fail(500, 'internal_error');
}

async function issueQr(bookingId: string, user: AuthUser, ctx: Ctx): Promise<Response> {
  const b = await ctx.store.getBookingForUser(bookingId, user.id);
  if (!b) return fail(404, 'booking_not_found');
  if (b.status !== 'reserved' && b.status !== 'active') return fail(409, `booking_${b.status}`);
  const expiresAt = new Date(new Date(b.planned_end_at).getTime() + 24 * 3600 * 1000);
  const qr = await signQr({ bookingId: b.id, nonce: b.qr_nonce, expiresAt }, ctx.qrSecret);
  return json(200, { qr, expires_at: expiresAt.toISOString() });
}

/** POST {booking_id} by a signed-in driver -> {qr, expires_at}. */
export async function handleBookingQr(req: Request, ctx: Ctx): Promise<Response> {
  if (req.method !== 'POST') return fail(405, 'method_not_allowed');
  const user = await ctx.getUser(req);
  if (!user) return fail(401, 'unauthorized');
  const body = await readJson(req);
  const id = body?.booking_id;
  if (typeof id !== 'string' || !UUID.test(id)) return fail(400, 'booking_id required');
  return issueQr(id, user, ctx);
}

/** POST {qr} from a QR scanner; header x-gate-key identifies the scanner. */
export async function handleQrScan(req: Request, ctx: Ctx): Promise<Response> {
  if (req.method !== 'POST') return fail(405, 'method_not_allowed');
  const key = req.headers.get('x-gate-key');
  if (!key) return fail(401, 'unauthorized');
  const gate = await ctx.store.getQrGateByKeyHash(await sha256Hex(key));
  if (!gate) return fail(401, 'unauthorized');

  const body = await readJson(req);
  let ref: { bookingId: string; nonce: string };
  try {
    ref = await verifyQr(String(body?.qr ?? ''), ctx.qrSecret, ctx.now());
  } catch (e) {
    if (e instanceof QrError) return json(e.code === 'expired' ? 410 : 400, { error: `qr_${e.code}`, open_barrier: false });
    throw e;
  }

  const booking = await ctx.store.getBooking(ref.bookingId);
  if (!booking || booking.qr_nonce !== ref.nonce) return json(400, { error: 'qr_invalid', open_barrier: false });
  if (booking.site_id !== gate.site_id) return json(400, { error: 'qr_wrong_site', open_barrier: false });

  try {
    const result = await ctx.store.processGateEvent({
      siteId: gate.site_id, gateCode: gate.code, direction: gate.direction, bookingId: booking.id, source: 'qr',
    });
    // A QR code always belongs to an app booking, so "not an app booking" here means
    // it was already used or released: keep the barrier shut.
    if (result.decision === 'not_app_booking') return json(200, { ...result, decision: 'not_valid_now', open_barrier: false });
    return json(200, result);
  } catch (e) {
    return dbError(e);
  }
}

/** Signed event from a site's parking system (ANPR). See webhook.ts for headers. */
export async function handleSiteWebhook(req: Request, ctx: Ctx): Promise<Response> {
  if (req.method !== 'POST') return fail(405, 'method_not_allowed');
  const siteId = req.headers.get('x-parkahead-site') ?? '';
  if (!UUID.test(siteId)) return fail(401, 'unauthorized');
  const integration = await ctx.store.getSiteIntegration(siteId);
  if (!integration) return fail(401, 'unauthorized');

  const raw = await req.text();
  const ok = await verifyWebhook(
    integration.webhook_secret,
    req.headers.get('x-parkahead-timestamp'),
    req.headers.get('x-parkahead-signature'),
    raw,
    ctx.now(),
  );
  if (!ok) return fail(401, 'bad_signature');

  const adapter = getAdapter(integration.adapter);
  if (!adapter) return fail(500, 'unknown_adapter');
  let signal;
  try {
    signal = adapter.parse(JSON.parse(raw));
  } catch (e) {
    if (e instanceof AdapterError || e instanceof SyntaxError) return fail(400, e.message);
    throw e;
  }

  try {
    const result = await ctx.store.processGateEvent({
      siteId, gateCode: signal.gateCode, direction: signal.direction, plate: signal.plate,
      source: integration.adapter === 'mock' ? 'mock' : 'anpr',
    });
    return json(200, result);
  } catch (e) {
    return dbError(e);
  }
}

// ---------------------------------------------------------------- driver app API

const NUMERIC = ['latitude', 'longitude', 'parking_fee', 'booking_fee', 'total_payable', 'overstay_fee',
  'commission', 'site_payout', 'platform_revenue', 'commission_pct'];

function clean(row: Row): Row {
  const out: Row = { ...row };
  for (const k of NUMERIC) if (out[k] !== null && out[k] !== undefined) out[k] = Number(out[k]);
  for (const [k, v] of Object.entries(out)) if (v instanceof Date) out[k] = v.toISOString();
  return out;
}

function intParam(v: unknown, min: number, max: number): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/**
 * REST API for the driver app, mounted at /functions/v1/app-api.
 *   GET  /sites                              malls with live free spaces
 *   GET  /quote?site_id=&minutes=&start_in=  price breakdown
 *   GET  /bookings                           my bookings
 *   POST /bookings {site_id, plate, minutes, start_in}
 *   GET  /bookings/:id
 *   POST /bookings/:id/cancel
 *   POST /bookings/:id/qr
 *   POST /bookings/:id/pay-test              demo only
 */
export async function handleAppApi(req: Request, ctx: Ctx): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^.*\/app-api/, '').replace(/\/+$/, '') || '/';
  const parts = path.split('/').filter(Boolean);
  const method = req.method;

  try {
    if (method === 'GET' && path === '/sites') {
      return json(200, (await ctx.store.listSites()).map(clean));
    }

    if (method === 'GET' && path === '/quote') {
      const siteId = url.searchParams.get('site_id') ?? '';
      const minutes = intParam(url.searchParams.get('minutes'), 1, 7 * 1440);
      const startIn = intParam(url.searchParams.get('start_in') ?? '0', 0, 120);
      if (!UUID.test(siteId) || minutes === null || startIn === null) return fail(400, 'invalid_quote_request');
      const startAt = new Date(ctx.now().getTime() + startIn * 60_000);
      return json(200, clean(await ctx.store.quote(siteId, minutes, startAt)));
    }

    if (parts[0] !== 'bookings') return fail(404, 'not_found');
    const user = await ctx.getUser(req);
    if (!user) return fail(401, 'unauthorized');

    if (parts.length === 1 && method === 'GET') {
      return json(200, (await ctx.store.myBookings(user)).map(clean));
    }

    if (parts.length === 1 && method === 'POST') {
      const body = await readJson(req);
      const siteId = body?.site_id;
      const minutes = intParam(body?.minutes, 1, 7 * 1440);
      const startIn = intParam(body?.start_in ?? 0, 0, 120);
      if (typeof siteId !== 'string' || !UUID.test(siteId) || typeof body?.plate !== 'string' || minutes === null || startIn === null) {
        return fail(400, 'invalid_booking_request');
      }
      const id = await ctx.store.createBooking(user, {
        siteId, plate: body.plate, minutes, startAt: new Date(ctx.now().getTime() + startIn * 60_000),
      });
      const [b] = await ctx.store.myBookings(user, id);
      return json(201, clean(b));
    }

    const id = parts[1];
    if (!id || !UUID.test(id)) return fail(404, 'not_found');
    const action = parts[2];

    if (!action && method === 'GET') {
      const [b] = await ctx.store.myBookings(user, id);
      return b ? json(200, clean(b)) : fail(404, 'booking_not_found');
    }
    if (action === 'qr' && method === 'POST') return issueQr(id, user, ctx);
    if (action === 'cancel' && method === 'POST') {
      await ctx.store.cancelBooking(user, id);
      const [b] = await ctx.store.myBookings(user, id);
      return json(200, clean(b));
    }
    if (action === 'pay-test' && method === 'POST') {
      if (!ctx.testPayments) return fail(403, 'test_payments_disabled');
      const [b] = await ctx.store.myBookings(user, id);
      if (!b) return fail(404, 'booking_not_found');
      await ctx.store.confirmPayment(id, 'test_' + Date.now());
      const [paid] = await ctx.store.myBookings(user, id);
      return json(200, clean(paid));
    }
    return fail(404, 'not_found');
  } catch (e) {
    return dbError(e);
  }
}
