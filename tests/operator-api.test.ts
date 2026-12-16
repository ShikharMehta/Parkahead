import { describe, it, expect, beforeEach } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { freshDb, asUser, SITE, USER_A, USER_OPS, USER_ADMIN } from '../dev/db.ts';
import { PgliteStore } from '../dev/pglite-store.ts';
import { handleOperatorApi, type Ctx } from '../supabase/functions/_shared/handlers.ts';

let db: PGlite;
let ctx: Ctx;

beforeEach(async () => {
  db = await freshDb();
  ctx = {
    store: new PgliteStore(db),
    qrSecret: 'test',
    now: () => new Date(),
    getUser: async (req) => {
      const id = req.headers.get('x-test-user');
      return id ? { id, token: 'test' } : null;
    },
  };
}, 60_000);

async function call(method: string, path: string, body?: unknown, user: string | null = USER_OPS) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (user) headers['x-test-user'] = user;
  const r = await handleOperatorApi(new Request(`http://test/functions/v1/operator-api${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }), ctx);
  return { status: r.status, body: await r.json() as any };
}

async function paidBooking(plate: string) {
  const b = (await asUser(db, USER_A, `select * from public.create_booking($1, $2, 720)`, [SITE, plate])).rows[0] as any;
  await db.query(`select public.confirm_booking_payment($1, 'pay')`, [b.id]);
  return b;
}

describe('operator API: access', () => {
  it('lists only the sites a user manages', async () => {
    expect((await call('GET', '/sites')).body).toEqual([expect.objectContaining({ name: 'DLF Mall of India', role: 'owner' })]);
    expect((await call('GET', '/sites', undefined, USER_ADMIN)).body[0].role).toBe('admin');
    expect((await call('GET', '/sites', undefined, USER_A)).body).toEqual([]);
    expect((await call('GET', '/sites', undefined, null)).status).toBe(401);
  });

  it('keeps drivers out of a site dashboard', async () => {
    expect((await call('GET', `/sites/${SITE}/overview`, undefined, USER_A)).status).toBe(403);
    expect((await call('GET', `/sites/${SITE}/bookings`, undefined, USER_A)).status).toBe(403);
  });

  it('blocks direct table writes, so changes go through the checked functions', async () => {
    await asUser(db, USER_OPS, `update public.site_settings set commission_pct = 1 where site_id = $1`, [SITE]);
    const s = (await db.query(`select commission_pct from public.site_settings`)).rows[0] as any;
    expect(Number(s.commission_pct)).toBe(15);
  });
});

describe('operator API: overview and bookings', () => {
  it('reports today\'s bookings, money split, live zones and gate events', async () => {
    await paidBooking('UP16AB1234');
    await paidBooking('DL3CAB0001');
    await db.query(`select public.process_gate_event($1, 'G1-ENTRY', 'entry', 'UP16AB1234', null, 'mock')`, [SITE]);
    const r = (await call('GET', `/sites/${SITE}/overview`)).body;
    expect(r.bookings).toBe(2);
    expect(Number(r.collected)).toBe(2 * (Number(r.site_payout) / 2 + Number(r.platform_revenue) / 2));
    expect(r.parked_now).toBe(1);
    expect(r.reserved_now).toBe(1);
    expect(r.hourly).toHaveLength(24);
    expect(r.hourly.reduce((a: number, b: number) => a + b, 0)).toBe(2);
    expect(r.zones).toHaveLength(4);
    expect(r.events[0]).toMatchObject({ decision: 'allow', plate: 'UP16AB1234' });
  });

  it('searches bookings by plate and status', async () => {
    await paidBooking('UP16AB1234');
    await paidBooking('DL3CAB0001');
    expect((await call('GET', `/sites/${SITE}/bookings?q=up16`)).body).toHaveLength(1);
    expect((await call('GET', `/sites/${SITE}/bookings?status=reserved`)).body).toHaveLength(2);
    expect((await call('GET', `/sites/${SITE}/bookings?status=active`)).body).toHaveLength(0);
  });
});

describe('operator API: pricing', () => {
  it('adds an hourly peak tariff that then prices bookings', async () => {
    const created = await call('POST', `/sites/${SITE}/tariffs`, {
      name: 'Evening peak', mode: 'hourly', priority: 50,
      config: { slabs: [{ minutes: 60, price: 50 }, { per_hour: 30 }], daily_cap: 300 },
    });
    expect(created.status).toBe(201);
    const q = (await call('GET', `/sites/${SITE}/quote?minutes=180`)).body;
    expect(q.parking_fee).toBe(110);
    expect(q.tariff_name).toBe('Evening peak');
    expect((await call('GET', `/sites/${SITE}/tariffs`)).body).toHaveLength(3);
  });

  it('rejects an invalid tariff and refuses to remove the last all-day tariff', async () => {
    const bad = await call('POST', `/sites/${SITE}/tariffs`, { name: 'Broken', mode: 'hourly', config: { slabs: [{ minutes: 60, price: 40 }] } });
    expect(bad).toMatchObject({ status: 400, body: { error: 'INVALID_TARIFF' } });
    const base = (await call('GET', `/sites/${SITE}/tariffs`)).body.find((t: any) => t.days_of_week === null);
    const off = await call('PUT', `/sites/${SITE}/tariffs/${base.id}`, { ...base, is_active: false });
    expect(off.body.error).toBe('NEED_BASE_TARIFF');
  });
});

describe('operator API: zones', () => {
  it('turns a zone into an app zone and back', async () => {
    const zones = (await call('GET', `/sites/${SITE}/zones`)).body;
    expect(zones).toHaveLength(24);
    const b = zones.find((z: any) => z.code === 'P1-B');
    expect((await call('PATCH', `/sites/${SITE}/zones/${b.id}`, { is_app_zone: true })).body.is_app_zone).toBe(true);
    expect((await call('PATCH', `/sites/${SITE}/zones/${b.id}`, { is_app_zone: false })).body.is_app_zone).toBe(false);
  });

  it('will not shrink or close a zone below its live bookings', async () => {
    await db.exec(`update public.zones set is_app_zone = false where site_id = '${SITE}' and code <> 'P1-A'`);
    await paidBooking('UP16AB1234');
    await paidBooking('DL3CAB0001');
    const a = (await call('GET', `/sites/${SITE}/zones`)).body.find((z: any) => z.code === 'P1-A');
    expect(a.held).toBe(2);
    expect((await call('PATCH', `/sites/${SITE}/zones/${a.id}`, { total_slots: 1 })).body.error).toBe('ZONE_HAS_BOOKINGS');
    expect((await call('PATCH', `/sites/${SITE}/zones/${a.id}`, { is_app_zone: false })).body.error).toBe('ZONE_HAS_BOOKINGS');
    expect((await call('PATCH', `/sites/${SITE}/zones/${a.id}`, { total_slots: 40 })).body.total_slots).toBe(40);
  });
});

describe('operator API: settings', () => {
  it('lets the mall change its rules but not ParkAhead\'s commission', async () => {
    const s = (await call('GET', `/sites/${SITE}/settings`)).body;
    expect(s).toMatchObject({ can_edit: true, can_edit_commercial: false });
    const ok = await call('PATCH', `/sites/${SITE}/settings`, { hold_minutes: 45, overstay_block_price: 30 });
    expect(ok.body).toMatchObject({ hold_minutes: 45 });
    expect(Number(ok.body.overstay_block_price)).toBe(30);
    const no = await call('PATCH', `/sites/${SITE}/settings`, { commission_pct: 5 });
    expect(no).toMatchObject({ status: 403, body: { error: 'FORBIDDEN_COMMERCIAL' } });
  });

  it('lets a ParkAhead admin change commercial terms, and rejects nonsense', async () => {
    const r = await call('PATCH', `/sites/${SITE}/settings`, { commission_pct: 12.5, booking_fee: 15 }, USER_ADMIN);
    expect(Number(r.body.commission_pct)).toBe(12.5);
    expect((await call('PATCH', `/sites/${SITE}/settings`, { hold_minutes: -5 })).body.error).toBe('INVALID_SETTING');
    expect((await call('PATCH', `/sites/${SITE}/settings`, { surprise: 1 })).body.error).toBe('UNKNOWN_SETTING');
  });
});
