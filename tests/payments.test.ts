import { describe, it, expect, beforeEach } from 'vitest';
import { createHmac } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { freshDb, asUser, SITE, USER_A, USER_B, USER_ADMIN, USER_OPS } from '../dev/db.ts';
import { PgliteStore } from '../dev/pglite-store.ts';
import {
  handleAppApi, handleOperatorApi, handleRazorpayWebhook, runPaymentsWorker, type Ctx,
} from '../supabase/functions/_shared/handlers.ts';
import { RazorpayGateway } from '../supabase/functions/_shared/payments.ts';

const KEY_ID = 'rzp_test_FAKEKEY';
const KEY_SECRET = 'test_key_secret';
const WEBHOOK_SECRET = 'test_webhook_secret';
const hmac = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('hex');

/** Stands in for api.razorpay.com: records every call. */
function fakeRazorpay() {
  const calls: { method: string; path: string; body: any; auth: string | null }[] = [];
  let n = 0;
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname.replace('/v1', '');
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method: init?.method ?? 'GET', path, body, auth: new Headers(init?.headers).get('authorization') });
    n++;
    if (path === '/orders') return new Response(JSON.stringify({ id: `order_T${n}`, status: 'created', amount: body.amount }));
    if (path.endsWith('/refund')) return new Response(JSON.stringify({ id: `rfnd_T${n}`, status: 'processed', amount: body.amount }));
    return new Response(JSON.stringify({ error: { description: 'not found' } }), { status: 404 });
  }) as typeof fetch;
  return { calls, gateway: new RazorpayGateway({ keyId: KEY_ID, keySecret: KEY_SECRET, webhookSecret: WEBHOOK_SECRET, fetchImpl }) };
}

let db: PGlite;
let ctx: Ctx;
let rzp: ReturnType<typeof fakeRazorpay>;

beforeEach(async () => {
  db = await freshDb();
  rzp = fakeRazorpay();
  ctx = {
    store: new PgliteStore(db),
    qrSecret: 'qr-secret',
    now: () => new Date(),
    getUser: async (req) => {
      const id = req.headers.get('x-test-user');
      return id ? { id, token: 'test' } : null;
    },
    payments: rzp.gateway,
    checkoutPageUrl: () => 'https://ops.test/pay/',
  };
}, 60_000);

async function app(method: string, path: string, body?: unknown, user: string | null = USER_A) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (user) headers['x-test-user'] = user;
  const r = await handleAppApi(new Request(`http://test/functions/v1/app-api${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }), ctx);
  return { status: r.status, body: await r.json() as any };
}

async function webhook(event: object, secret = WEBHOOK_SECRET) {
  const raw = JSON.stringify(event);
  const r = await handleRazorpayWebhook(new Request('http://test/razorpay-webhook', {
    method: 'POST', body: raw, headers: { 'x-razorpay-signature': hmac(secret, raw) },
  }), ctx);
  return { status: r.status, body: await r.json() as any };
}

const captured = (orderId: string, paymentId: string, amount: number) => ({
  event: 'payment.captured',
  payload: { payment: { entity: { id: paymentId, order_id: orderId, amount, status: 'captured' } } },
});

async function bookAndStartPayment(plate = 'UP16AB1234', user = USER_A) {
  const b = await app('POST', '/bookings', { site_id: SITE, plate, minutes: 720, start_in: 0 }, user);
  const pay = await app('POST', `/bookings/${b.body.id}/pay`, undefined, user);
  return { booking: b.body, pay: pay.body, status: pay.status };
}

const token = (checkoutUrl: string) => new URL(checkoutUrl).searchParams.get('t')!;

describe('starting a payment', () => {
  it('falls back to simulated payment when Razorpay is not configured', async () => {
    ctx.payments = null;
    ctx.testPayments = true;
    const { pay } = await bookAndStartPayment();
    expect(pay).toEqual({ mode: 'test' });
  });

  it('creates one Razorpay order in paise and reuses it', async () => {
    const { booking, pay } = await bookAndStartPayment();
    expect(pay).toMatchObject({ mode: 'razorpay', order_id: 'order_T1', amount: 80, key_id: KEY_ID });
    expect(pay.checkout_url).toMatch(/^https:\/\/ops\.test\/pay\/\?t=CK1\./);
    const order = rzp.calls[0];
    expect(order).toMatchObject({ method: 'POST', path: '/orders' });
    expect(order.auth).toBe('Basic ' + Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64'));
    expect(order.body).toMatchObject({ amount: 8000, currency: 'INR', notes: { booking_id: booking.id, kind: 'booking' } });
    expect(order.body.transfers).toBeUndefined();   // no mall account yet

    const again = await app('POST', `/bookings/${booking.id}/pay`);
    expect(again.body.order_id).toBe('order_T1');
    expect(rzp.calls.filter((c) => c.path === '/orders')).toHaveLength(1);
  });

  it('sends the mall its share through Route when it has a linked account', async () => {
    await db.exec(`update public.site_settings set razorpay_account_id = 'acc_DLFMOI001' where site_id = '${SITE}'`);
    await bookAndStartPayment();
    expect(rzp.calls[0].body.transfers).toEqual([{
      account: 'acc_DLFMOI001', amount: 5950, currency: 'INR', notes: expect.any(Object),
      linked_account_notes: ['booking_id'], on_hold: false,
    }]);
  });

  it('only lets the driver pay for their own booking', async () => {
    const { booking } = await bookAndStartPayment();
    expect((await app('POST', `/bookings/${booking.id}/pay`, undefined, USER_B)).status).toBe(404);
  });
});

describe('completing a payment', () => {
  it('checkout page: shows the order, then confirms a correctly signed payment', async () => {
    const { booking, pay } = await bookAndStartPayment();
    const t = token(pay.checkout_url);
    const info = await app('GET', `/checkout/info?t=${encodeURIComponent(t)}`, undefined, null);
    expect(info.body).toMatchObject({ key_id: KEY_ID, order_id: 'order_T1', amount_paise: 8000, site_name: 'DLF Mall of India' });

    const bad = await app('POST', '/checkout/verify', { t, razorpay_payment_id: 'pay_X', razorpay_signature: 'nope' }, null);
    expect(bad).toMatchObject({ status: 400, body: { error: 'bad_signature' } });

    const ok = await app('POST', '/checkout/verify', {
      t, razorpay_order_id: 'order_T1', razorpay_payment_id: 'pay_X', razorpay_signature: hmac(KEY_SECRET, 'order_T1|pay_X'),
    }, null);
    expect(ok.body.result).toBe('reserved');
    expect((await app('GET', `/bookings/${booking.id}`)).body.status).toBe('reserved');
  });

  it('rejects a tampered or expired checkout link', async () => {
    const { pay } = await bookAndStartPayment();
    const t = token(pay.checkout_url);
    expect((await app('GET', `/checkout/info?t=${t}x`, undefined, null)).status).toBe(401);
    ctx.now = () => new Date(Date.now() + 31 * 60 * 1000);
    expect((await app('GET', `/checkout/info?t=${t}`, undefined, null)).status).toBe(401);
  });

  it('webhook confirms the booking even if the app never came back, once only', async () => {
    const { booking } = await bookAndStartPayment();
    const first = await webhook(captured('order_T1', 'pay_W1', 8000));
    expect(first.body.result.result).toBe('reserved');
    const dup = await webhook({ event: 'order.paid', payload: { order: { entity: { id: 'order_T1' } }, payment: { entity: { id: 'pay_W1', amount: 8000 } } } });
    expect(dup.body.result.result).toBe('already');
    expect((await app('GET', `/bookings/${booking.id}`)).body.status).toBe('reserved');
  });

  it('webhook rejects bad signatures and wrong amounts', async () => {
    await bookAndStartPayment();
    expect((await webhook(captured('order_T1', 'pay_W1', 8000), 'wrong-secret')).status).toBe(401);
    expect((await webhook(captured('order_T1', 'pay_W1', 100))).body.error).toBe('AMOUNT_MISMATCH');
  });

  it('refunds in full, reversing the mall transfer, when payment lands after the booking expired', async () => {
    await db.exec(`update public.site_settings set razorpay_account_id = 'acc_DLFMOI001' where site_id = '${SITE}'`);
    const { booking } = await bookAndStartPayment();
    await db.query(`update public.bookings set payment_expires_at = now() - interval '1 minute' where id = $1`, [booking.id]);
    await runPaymentsWorker(ctx);   // expires the unpaid booking
    const late = await webhook(captured('order_T1', 'pay_LATE', 8000));
    expect(late.body.result.result).toBe('refund_queued');

    const run = await runPaymentsWorker(ctx);
    expect(run.refunds).toEqual({ requested: 1, failed: 0 });
    const refundCall = rzp.calls.find((c) => c.path === '/payments/pay_LATE/refund')!;
    expect(refundCall.body).toMatchObject({ amount: 8000, reverse_all: true });
    const p = (await db.query(`select status, refunded_amount from public.payments where provider_payment_id = 'pay_LATE'`)).rows[0] as any;
    expect(p.status).toBe('refunded');
  });
});

describe('no-shows and overstay', () => {
  it('queues the site\'s no-show refund share of the parking fee', async () => {
    await db.exec(`update public.site_settings set no_show_refund_pct = 50 where site_id = '${SITE}'`);
    const { booking } = await bookAndStartPayment();
    await webhook(captured('order_T1', 'pay_NS', 8000));
    await db.query(`update public.bookings set hold_until = now() - interval '1 minute' where id = $1`, [booking.id]);
    const run = await runPaymentsWorker(ctx);
    expect((run.expired as any).no_show).toBe(1);
    const refundCall = rzp.calls.find((c) => c.path === '/payments/pay_NS/refund')!;
    expect(refundCall.body.amount).toBe(3500);   // 50% of the Rs 70 parking fee; booking fee kept
    expect(refundCall.body.reverse_all).toBeUndefined();
  });

  it('holds the exit for unpaid overstay, takes payment in the app, then opens', async () => {
    await db.exec(`update public.site_settings set overstay_block_price = 30, overstay_exit_policy = 'block_until_paid' where site_id = '${SITE}'`);
    const { booking } = await bookAndStartPayment();
    await webhook(captured('order_T1', 'pay_B', 8000));
    await db.query(`select public.process_gate_event($1, 'G1', 'entry', 'UP16AB1234')`, [SITE]);
    await db.query(`update public.bookings set planned_end_at = now() - interval '70 minutes' where id = $1`, [booking.id]);

    const held = (await db.query(`select public.process_gate_event($1, 'G1', 'exit', 'UP16AB1234') r`, [SITE])).rows[0] as any;
    expect(held.r).toMatchObject({ decision: 'pay_overstay', open_barrier: false, overstay_due: 60 });
    expect((await app('GET', `/bookings/${booking.id}`)).body.overstay_due).toBe(60);

    const pay = await app('POST', `/bookings/${booking.id}/overstay/pay`);
    expect(pay.body).toMatchObject({ mode: 'razorpay', amount: 60 });
    const t = token(pay.body.checkout_url);
    const ok = await app('POST', '/checkout/verify', {
      t, razorpay_payment_id: 'pay_OV', razorpay_signature: hmac(KEY_SECRET, `${pay.body.order_id}|pay_OV`),
    }, null);
    expect(ok.body.result).toBe('overstay_paid');

    const out = (await db.query(`select public.process_gate_event($1, 'G1', 'exit', 'UP16AB1234') r`, [SITE])).rows[0] as any;
    expect(out.r).toMatchObject({ decision: 'allow', open_barrier: true, overstay_due: 0 });
    expect((await app('GET', `/bookings/${booking.id}`)).body).toMatchObject({ status: 'completed', overstay_due: 0 });
  });
});

describe('mall Razorpay account', () => {
  async function ops(method: string, path: string, body: unknown, user: string) {
    const r = await handleOperatorApi(new Request(`http://test/functions/v1/operator-api/sites/${SITE}${path}`, {
      method, headers: { 'content-type': 'application/json', 'x-test-user': user }, body: JSON.stringify(body),
    }), ctx);
    return { status: r.status, body: await r.json() as any };
  }

  it('is set only by a ParkAhead admin, in Razorpay\'s acc_ format', async () => {
    expect((await ops('PATCH', '/settings', { razorpay_account_id: 'acc_ABC123' }, USER_OPS)).status).toBe(403);
    expect((await ops('PATCH', '/settings', { razorpay_account_id: 'bank 123' }, USER_ADMIN)).body.error).toBe('INVALID_SETTING');
    expect((await ops('PATCH', '/settings', { razorpay_account_id: 'acc_ABC123' }, USER_ADMIN)).body.razorpay_account_id).toBe('acc_ABC123');
  });
});

describe('payment functions are server-only', () => {
  it('a driver cannot mark their own payment as paid', async () => {
    await bookAndStartPayment();
    await expect(asUser(db, USER_A, `select public.pay_mark_paid('order_T1', 'pay_FAKE')`)).rejects.toThrow(/permission denied/);
  });
});
