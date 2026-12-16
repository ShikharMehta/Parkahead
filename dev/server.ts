// ParkAhead local demo: the real edge-function handlers on an embedded Postgres,
// a mock mall that sends signed ANPR events, and a browser gate simulator.
// Run: npm run demo  ->  http://localhost:8787

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, normalize, extname } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { freshDb, asUser, SITE, USER_A } from './db.ts';
import { PgliteStore } from './pglite-store.ts';
import {
  handleAppApi, handleOperatorApi, handleBookingQr, handleQrScan, handleSiteWebhook, handleRazorpayWebhook,
  runPaymentsWorker, json, type Ctx,
} from '../supabase/functions/_shared/handlers.ts';
import { RazorpayGateway } from '../supabase/functions/_shared/payments.ts';
import { signWebhook } from '../supabase/functions/_shared/webhook.ts';

// Optional .env next to package.json: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET (test keys).
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const PORT = Number(process.env.PORT ?? 8787);
// The demo never takes real money: only Razorpay test keys (rzp_test_...) are used here.
const liveKeyGiven = !!process.env.RAZORPAY_KEY_ID && !process.env.RAZORPAY_KEY_ID.startsWith('rzp_test_');
const RAZORPAY = process.env.RAZORPAY_KEY_ID?.startsWith('rzp_test_') && process.env.RAZORPAY_KEY_SECRET
  ? new RazorpayGateway({
      keyId: process.env.RAZORPAY_KEY_ID, keySecret: process.env.RAZORPAY_KEY_SECRET,
      webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? null,
    })
  : null;
const QR_SECRET = 'dev-only-qr-secret';
const page = () => readFileSync(new URL('./simulator.html', import.meta.url), 'utf8');
const qrLib = () => readFileSync(new URL('../node_modules/qrcode-generator/qrcode.js', import.meta.url), 'utf8');

let db: PGlite;
let ctx: Ctx;

async function boot() {
  db = await freshDb();
  // Recent sample history so the operator dashboard is not empty. Set DEMO_SAMPLE=0 to start blank.
  if (process.env.DEMO_SAMPLE !== '0') await db.exec(readFileSync(new URL('./sample-day.sql', import.meta.url), 'utf8'));
  ctx = {
    store: new PgliteStore(db),
    qrSecret: QR_SECRET,
    now: () => new Date(),
    // Demo sign-in: the simulator and the app in demo mode act as one driver.
    getUser: async (req) => {
      const id = req.headers.get('x-demo-user');
      return id && /^[0-9a-f-]{36}$/i.test(id) ? { id, token: 'demo' } : null;
    },
    // With Razorpay test keys in .env the app uses real (test-mode) checkout; otherwise payment is simulated.
    testPayments: !RAZORPAY,
    payments: RAZORPAY,
    checkoutPageUrl: (req) => `${new URL(req.url).origin}/ops/pay/`,
  };
}

// PGlite has one connection, so requests run one at a time.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
};

// Serves the Flutter web build (app/build/web, built with --base-href /app/) if present.
const MIME: Record<string, string> = {
  '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.ico': 'image/x-icon', '.frag': 'application/octet-stream', '.bin': 'application/octet-stream',
};
// Driver app web build (app/build/web, built with --base-href /app/) and the
// operator dashboard export (dashboard/out, built with npm run build:dashboard).
const appRoot = fileURLToPath(new URL('../app/build/web/', import.meta.url));
const opsRoot = fileURLToPath(new URL('../dashboard/out/', import.meta.url));
function serveStatic(root: string, prefix: string, pathname: string): Response {
  const rel = decodeURIComponent(pathname.slice(prefix.length)) || 'index.html';
  let file = normalize(join(root, rel));
  if (!file.startsWith(root)) return json(404, { error: 'not_found' });
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file) && existsSync(file + '.html')) file += '.html';
  if (!existsSync(file)) file = join(root, 'index.html');
  if (!existsSync(file)) return json(404, { error: 'not_built', hint: prefix === '/ops/' ? 'npm run build:dashboard' : 'see README: driver app web build' });
  return new Response(readFileSync(file), { headers: { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' } });
}

const rows = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows;

async function demoState() {
  return json(200, {
    now: new Date().toISOString(),
    zones: await rows(`select * from public.zone_availability($1)`, [SITE]),
    bookings: await rows(`
      select b.id, b.vehicle_plate, b.status, z.code as zone, b.start_at, b.planned_end_at, b.hold_until,
             b.entered_at, b.exited_at, b.parking_fee, b.booking_fee, b.commission, b.site_payout,
             b.platform_revenue, b.total_payable, b.overstay_minutes, b.overstay_fee, b.duration_minutes
      from public.bookings b join public.zones z on z.id = b.zone_id
      order by b.created_at desc limit 12`),
    events: await rows(`
      select created_at, gate_code, direction, plate, source, decision, detail
      from public.gate_events order by id desc limit 15`),
    settings: (await rows(`select * from public.site_settings where site_id = $1`, [SITE]))[0],
  });
}

async function demoBook(body: any) {
  try {
    const b = (await asUser(db, USER_A, `select * from public.create_booking($1, $2, $3)`,
      [SITE, String(body.plate ?? ''), Number(body.minutes ?? 720)])).rows[0] as any;
    await db.query(`select public.confirm_booking_payment($1, $2)`, [b.id, 'test_pay_' + Date.now()]);
    return json(200, { booking_id: b.id });
  } catch (e) {
    return json(400, { error: (e as Error).message });
  }
}

async function demoTimeTravel(body: any) {
  const m = Math.max(0, Math.min(Number(body.minutes ?? 0), 60 * 24 * 3));
  await db.query(`
    update public.bookings set
      start_at = start_at - make_interval(mins => $2), planned_end_at = planned_end_at - make_interval(mins => $2),
      hold_until = hold_until - make_interval(mins => $2), entered_at = entered_at - make_interval(mins => $2),
      payment_expires_at = payment_expires_at - make_interval(mins => $2)
    where id = $1`, [body.booking_id, m]);
  // In production the scheduler runs this every minute.
  const r = (await rows(`select public.expire_bookings() as r`))[0];
  return json(200, { shifted_minutes: m, expiry: r.r });
}

// The mock mall: what a mall's ANPR system would send when a camera reads a plate.
async function mockMallAnpr(body: any) {
  const integ = await ctx.store.getSiteIntegration(SITE);
  const payload = JSON.stringify({
    gate_code: body.direction === 'exit' ? 'G1-EXIT' : 'G1-ENTRY',
    direction: body.direction, plate: body.plate, captured_at: new Date().toISOString(),
  });
  const ts = Math.floor(Date.now() / 1000);
  const req = new Request(`http://localhost:${PORT}/functions/v1/site-webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-parkahead-site': SITE, 'x-parkahead-timestamp': String(ts),
      'x-parkahead-signature': await signWebhook(integ!.webhook_secret, ts, payload),
    },
    body: payload,
  });
  return handleSiteWebhook(req, ctx);
}

function toRequest(req: IncomingMessage, body: Buffer): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(',') : v);
  // Keep the host the client used (e.g. a laptop's Wi-Fi address from a phone) so links point back correctly.
  const host = /^[A-Za-z0-9.:\[\]-]+$/.test(req.headers.host ?? '') ? req.headers.host : `localhost:${PORT}`;
  return new Request(`http://${host}${req.url}`, {
    method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
  });
}

async function route(req: Request): Promise<Response> {
  const { pathname } = new URL(req.url);
  const body = () => req.clone().json().catch(() => ({}));
  switch (`${req.method} ${pathname}`) {
    case 'GET /': return new Response(page(), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    case 'GET /vendor/qrcode.js': return new Response(qrLib(), { headers: { 'content-type': 'text/javascript' } });
    case 'POST /functions/v1/booking-qr': return handleBookingQr(req, ctx);
    case 'POST /functions/v1/gate-qr-scan': return handleQrScan(req, ctx);
    case 'POST /functions/v1/site-webhook': return handleSiteWebhook(req, ctx);
    case 'POST /functions/v1/razorpay-webhook': return handleRazorpayWebhook(req, ctx);
    case 'POST /mock-mall/anpr': return mockMallAnpr(await body());
    case 'GET /demo/state': return demoState();
    case 'POST /demo/book': return demoBook(await body());
    case 'POST /demo/time-travel': return demoTimeTravel(await body());
    case 'POST /demo/reset': await boot(); return json(200, { ok: true });
    case 'GET /ops': return Response.redirect(new URL('/ops/', req.url), 302);
    default:
      if (pathname.startsWith('/functions/v1/app-api')) return handleAppApi(req, ctx);
      if (pathname.startsWith('/functions/v1/operator-api')) return handleOperatorApi(req, ctx);
      if (pathname.startsWith('/app/')) return serveStatic(appRoot, '/app/', pathname);
      if (pathname === '/ops' || pathname.startsWith('/ops/')) return serveStatic(opsRoot, '/ops/', pathname);
      return json(404, { error: 'not_found' });
  }
}

async function onRequest(req: IncomingMessage, res: ServerResponse) {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  try {
    const r = await serial(() => route(toRequest(req, Buffer.concat(chunks))));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    console.error(e);
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'internal_error' }));
  }
}

await boot();
// What the scheduler does in production: expire bookings and send queued refunds.
setInterval(() => serial(() => runPaymentsWorker(ctx)).catch((e) => console.error('worker:', e.message)), 30_000);
createServer(onRequest).listen(PORT, () => {
  console.log(`ParkAhead demo running at http://localhost:${PORT}`);
  console.log(`  Gate simulator:      http://localhost:${PORT}/`);
  console.log(`  Driver app (web):    http://localhost:${PORT}/app/`);
  console.log(`  Operator dashboard:  http://localhost:${PORT}/ops/`);
  if (liveKeyGiven) console.log('Payments: .env has a LIVE Razorpay key, which the demo will not use. Put test keys (rzp_test_...) there.');
  console.log(RAZORPAY ? `Payments: Razorpay test mode (key ${RAZORPAY.keyId})` : 'Payments: simulated (add Razorpay test keys to .env for real checkout)');
  console.log(`Demo mall: DLF Mall of India (4 app zones, 2,000 spaces). Ctrl+C to stop.`);
});
