import { describe, it, expect, beforeEach } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { freshDb, SITE, USER_A, USER_B } from '../dev/db.ts';
import { PgliteStore } from '../dev/pglite-store.ts';
import { handleAppApi, handleQrScan, type Ctx } from '../supabase/functions/_shared/handlers.ts';

let db: PGlite;
let ctx: Ctx;

beforeEach(async () => {
  db = await freshDb();
  ctx = {
    store: new PgliteStore(db),
    qrSecret: 'test-secret',
    now: () => new Date(),
    getUser: async (req) => {
      const id = req.headers.get('x-test-user');
      return id ? { id, token: 'test' } : null;
    },
    testPayments: true,
  };
}, 60_000);

async function call(method: string, path: string, body?: unknown, user: string | null = USER_A) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (user) headers['x-test-user'] = user;
  const r = await handleAppApi(new Request(`http://test/functions/v1/app-api${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }), ctx);
  return { status: r.status, body: await r.json() as any };
}

const newBooking = (plate = 'UP16AB1234', minutes = 720) =>
  call('POST', '/bookings', { site_id: SITE, plate, minutes, start_in: 0 });

describe('driver app API', () => {
  it('lists malls with live free spaces, signed in or not', async () => {
    const r = await call('GET', '/sites', undefined, null);
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(1);
    expect(r.body[0]).toMatchObject({ name: 'DLF Mall of India', app_capacity: 336, app_free: 336, hold_minutes: 60 });
    expect(typeof r.body[0].latitude).toBe('number');
  });

  it('quotes a price with the breakdown', async () => {
    const r = await call('GET', `/quote?site_id=${SITE}&minutes=720&start_in=0`, undefined, null);
    expect(r.status).toBe(200);
    expect(r.body.booking_fee).toBe(10);
    expect(r.body.total_payable).toBe(r.body.parking_fee + 10);
    expect((await call('GET', `/quote?site_id=${SITE}&minutes=0`)).status).toBe(400);
  });

  it('books, pays (test), shows the ticket and issues a working QR code', async () => {
    const created = await newBooking();
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'pending_payment', vehicle_plate: 'UP16AB1234', site_name: 'DLF Mall of India' });
    expect(created.body.zone_code).toMatch(/^P\d-A$/);

    expect((await call('POST', `/bookings/${created.body.id}/qr`)).status).toBe(409);   // not paid yet

    const paid = await call('POST', `/bookings/${created.body.id}/pay-test`);
    expect(paid.body.status).toBe('reserved');

    const qr = await call('POST', `/bookings/${created.body.id}/qr`);
    expect(qr.status).toBe(200);
    const gate = await handleQrScan(new Request('http://test/gate', {
      method: 'POST', headers: { 'x-gate-key': 'demo-scanner-entry' }, body: JSON.stringify({ qr: qr.body.qr }),
    }), ctx);
    expect((await gate.json() as any).decision).toBe('allow');

    const ticket = await call('GET', `/bookings/${created.body.id}`);
    expect(ticket.body.status).toBe('active');
    expect(ticket.body.entered_at).toBeTruthy();

    const space = await call('GET', '/sites');
    expect(space.body[0].app_free).toBe(335);
  });

  it('keeps bookings private and requires sign-in', async () => {
    const b = await newBooking();
    expect((await call('GET', '/bookings', undefined, null)).status).toBe(401);
    expect((await call('GET', `/bookings/${b.body.id}`, undefined, USER_B)).status).toBe(404);
    expect((await call('POST', `/bookings/${b.body.id}/pay-test`, undefined, USER_B)).status).toBe(404);
    expect((await call('GET', '/bookings', undefined, USER_B)).body).toHaveLength(0);
    expect((await call('GET', '/bookings')).body).toHaveLength(1);
  });

  it('cancels an unpaid booking and reports booking errors by code', async () => {
    const b = await newBooking();
    const c = await call('POST', `/bookings/${b.body.id}/cancel`);
    expect(c.body.status).toBe('cancelled');
    const dup1 = await newBooking('DL3CAB1111');
    expect(dup1.status).toBe(201);
    const dup2 = await newBooking('DL 3C AB 1111');
    expect(dup2).toMatchObject({ status: 400, body: { error: 'PLATE_ALREADY_BOOKED' } });
    const ahead = await call('POST', '/bookings', { site_id: SITE, plate: 'HR26AA0001', minutes: 60, start_in: 45 });
    expect(ahead.body.error).toBe('TOO_FAR_AHEAD');
  });

  it('refuses test payments when they are switched off', async () => {
    ctx.testPayments = false;
    const b = await newBooking();
    expect((await call('POST', `/bookings/${b.body.id}/pay-test`)).status).toBe(403);
  });
});
