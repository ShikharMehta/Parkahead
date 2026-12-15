import { describe, it, expect, beforeEach } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { freshDb, asUser, SITE, USER_A, USER_B } from '../dev/db.ts';
import { PgliteStore } from '../dev/pglite-store.ts';
import { handleBookingQr, handleQrScan, handleSiteWebhook, type Ctx } from '../supabase/functions/_shared/handlers.ts';
import { signQr, verifyQr } from '../supabase/functions/_shared/qr.ts';
import { signWebhook } from '../supabase/functions/_shared/webhook.ts';

const SECRET = 'test-qr-secret';
let db: PGlite;
let ctx: Ctx;

beforeEach(async () => {
  db = await freshDb();
  ctx = {
    store: new PgliteStore(db),
    qrSecret: SECRET,
    now: () => new Date(),
    getUser: async (req) => {
      const id = req.headers.get('x-test-user');
      return id ? { id, token: 'test' } : null;
    },
  };
}, 60_000);

async function paidBooking(plate = 'UP16AB1234', user = USER_A) {
  const b = (await asUser(db, user, `select * from public.create_booking($1, $2, 720)`, [SITE, plate])).rows[0] as any;
  await db.query(`select public.confirm_booking_payment($1, 'pay_x')`, [b.id]);
  return b;
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://test${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function getQr(bookingId: string, user = USER_A) {
  const r = await handleBookingQr(post('/booking-qr', { booking_id: bookingId }, { 'x-test-user': user }), ctx);
  return { status: r.status, body: await r.json() as any };
}

const scan = async (qr: string, key: string) => {
  const r = await handleQrScan(post('/gate-qr-scan', { qr }, { 'x-gate-key': key }), ctx);
  return { status: r.status, body: await r.json() as any };
};

async function webhook(body: object, opts: { secret?: string; ts?: number; site?: string } = {}) {
  const raw = JSON.stringify(body);
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const sig = await signWebhook(opts.secret ?? 'demo-webhook-secret', ts, raw);
  const r = await handleSiteWebhook(new Request('http://test/site-webhook', {
    method: 'POST', body: raw,
    headers: { 'x-parkahead-site': opts.site ?? SITE, 'x-parkahead-timestamp': String(ts), 'x-parkahead-signature': sig },
  }), ctx);
  return { status: r.status, body: await r.json() as any };
}

describe('QR codes', () => {
  it('round-trips and rejects tampering and expiry', async () => {
    const t = await signQr({ bookingId: 'b1', nonce: 'n1', expiresAt: new Date(Date.now() + 60_000) }, SECRET);
    expect(await verifyQr(t, SECRET, new Date())).toEqual({ bookingId: 'b1', nonce: 'n1' });
    await expect(verifyQr(t, 'other-secret', new Date())).rejects.toThrow('invalid');
    await expect(verifyQr(t.slice(0, -2) + 'xx', SECRET, new Date())).rejects.toThrow('invalid');
    await expect(verifyQr(t, SECRET, new Date(Date.now() + 120_000))).rejects.toThrow('expired');
  });

  it('is issued only to the booking owner, and only once paid', async () => {
    const b = await paidBooking();
    expect((await getQr(b.id, USER_B)).status).toBe(404);
    const ok = await getQr(b.id);
    expect(ok.status).toBe(200);
    expect(ok.body.qr).toMatch(/^PA1\./);

    const unpaid = (await asUser(db, USER_A, `select * from public.create_booking($1, 'DL3CAB9999', 60)`, [SITE])).rows[0] as any;
    expect((await getQr(unpaid.id)).status).toBe(409);
  });

  it('opens the entry once, refuses reuse, then opens the exit', async () => {
    const b = await paidBooking();
    const { qr } = (await getQr(b.id)).body;
    const first = await scan(qr, 'demo-scanner-entry');
    expect(first.body).toMatchObject({ decision: 'allow', open_barrier: true });
    const again = await scan(qr, 'demo-scanner-entry');
    expect(again.body).toMatchObject({ decision: 'not_valid_now', open_barrier: false });
    const exit = await scan(qr, 'demo-scanner-exit');
    expect(exit.body).toMatchObject({ decision: 'allow', open_barrier: true });
  });

  it('rejects unknown scanners and forged codes', async () => {
    const b = await paidBooking();
    const { qr } = (await getQr(b.id)).body;
    expect((await scan(qr, 'not-a-real-key')).status).toBe(401);
    const forged = await signQr({ bookingId: b.id, nonce: b.qr_nonce, expiresAt: new Date(Date.now() + 3600_000) }, 'wrong-secret');
    expect((await scan(forged, 'demo-scanner-entry')).body.error).toBe('qr_invalid');
    const staleNonce = await signQr({ bookingId: b.id, nonce: 'old', expiresAt: new Date(Date.now() + 3600_000) }, SECRET);
    expect((await scan(staleNonce, 'demo-scanner-entry')).body.error).toBe('qr_invalid');
  });
});

describe('site webhook (mall ANPR)', () => {
  it('opens for a booked plate and leaves walk-ins to the mall', async () => {
    await paidBooking('UP16AB1234');
    const walkIn = await webhook({ gate_code: 'G1-ENTRY', direction: 'entry', plate: 'HR26XY0001' });
    expect(walkIn.body).toMatchObject({ decision: 'not_app_booking', open_barrier: null });
    const booked = await webhook({ gate_code: 'G1-ENTRY', direction: 'entry', plate: 'UP 16 AB 1234' });
    expect(booked.body).toMatchObject({ decision: 'allow', open_barrier: true });
    const ev = (await db.query(`select source from public.gate_events order by id desc limit 1`)).rows[0] as any;
    expect(ev.source).toBe('mock');
  });

  it('rejects bad signatures, unknown sites and replayed events', async () => {
    const body = { gate_code: 'G1-ENTRY', direction: 'entry', plate: 'UP16AB1234' };
    expect((await webhook(body, { secret: 'wrong' })).status).toBe(401);
    expect((await webhook(body, { site: '22222222-2222-4222-8222-222222222222' })).status).toBe(401);
    expect((await webhook(body, { ts: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(401);
  });

  it('rejects malformed events', async () => {
    const r = await webhook({ gate_code: 'G1-ENTRY', direction: 'sideways', plate: 'UP16AB1234' });
    expect(r.status).toBe(400);
  });
});
