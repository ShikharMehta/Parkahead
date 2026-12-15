import { describe, it, expect, beforeEach } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { freshDb, asUser, one, num, SITE, USER_A, USER_B } from './helpers';

let db: PGlite;
beforeEach(async () => { db = await freshDb(); }, 60_000);

const book = (user: string, plate: string, minutes = 720, startSql = 'now()') =>
  asUser(db, user, `select * from public.create_booking($1, $2, $3, ${startSql})`, [SITE, plate, minutes]);

describe('demo mall seed', () => {
  it('has 4 levels, 24 zones, 2,000 spaces and one app zone per level', async () => {
    const r = await one(db, `select count(*) zones, sum(total_slots) slots,
      count(*) filter (where is_app_zone) app_zones,
      count(distinct level_id) filter (where is_app_zone) app_levels
      from public.zones where site_id = $1`, [SITE]);
    expect(num(r.zones)).toBe(24);
    expect(num(r.slots)).toBe(2000);
    expect(num(r.app_zones)).toBe(4);
    expect(num(r.app_levels)).toBe(4);
  });
});

describe('pricing', () => {
  it('weekday Rs 70 / 12 hrs: Rs 10 booking fee, 15% commission', async () => {
    const q = (await one(db, `select public.quote_price($1, 720, '2026-12-16 10:00+05:30') q`, [SITE])).q;
    expect(num(q.parking_fee)).toBe(70);
    expect(num(q.booking_fee)).toBe(10);
    expect(num(q.commission)).toBe(10.5);
    expect(num(q.site_payout)).toBe(59.5);
    expect(num(q.platform_revenue)).toBe(20.5);
    expect(num(q.total_payable)).toBe(80);
  });

  it('weekend tariff wins on Saturday and a 13-hour stay costs two windows', async () => {
    const q = (await one(db, `select public.quote_price($1, 780, '2026-12-19 10:00+05:30') q`, [SITE])).q;
    expect(q.tariff_name).toMatch(/Weekend/);
    expect(num(q.parking_fee)).toBe(200);
  });

  it('hourly slabs with daily cap', async () => {
    const cfg = `'{"slabs":[{"minutes":60,"price":40},{"per_hour":20}],"daily_cap":200}'::jsonb`;
    const fee = async (m: number) => num((await one(db, `select public.tariff_base_fee('hourly', ${cfg}, ${m}) f`)).f);
    expect(await fee(30)).toBe(40);
    expect(await fee(61)).toBe(60);
    expect(await fee(180)).toBe(80);
    expect(await fee(1440)).toBe(200);   // capped
    expect(await fee(1500)).toBe(240);   // one capped day + first hour of the next
  });

  it('free period, peak multiplier and zone surcharge', async () => {
    const free = await one(db, `select public.tariff_base_fee('flat_window',
      '{"price":70,"window_minutes":720,"free_minutes":120}', 100) f`);
    expect(num(free.f)).toBe(0);
    await db.exec(`insert into public.tariffs (site_id, name, mode, config, priority)
      values ('${SITE}', 'Festival peak', 'flat_window',
      '{"price":70,"window_minutes":720,"multiplier":1.5,"zone_surcharge":{"ev":50}}', 99)`);
    const std = (await one(db, `select public.quote_price($1, 720, now(), 'standard') q`, [SITE])).q;
    const ev = (await one(db, `select public.quote_price($1, 720, now(), 'ev') q`, [SITE])).q;
    expect(num(std.parking_fee)).toBe(105);
    expect(num(ev.parking_fee)).toBe(155);
  });

  it('commission minimum, maximum and site-paid booking fee are configurable', async () => {
    await db.exec(`update public.site_settings set min_commission = 15, max_commission = 40 where site_id = '${SITE}'`);
    expect(num((await one(db, `select public.split_fee($1, 70) s`, [SITE])).s.commission)).toBe(15);
    expect(num((await one(db, `select public.split_fee($1, 500) s`, [SITE])).s.commission)).toBe(40);
    await db.exec(`update public.site_settings set booking_fee_payer = 'site', min_commission = 0, max_commission = null where site_id = '${SITE}'`);
    const s = (await one(db, `select public.split_fee($1, 100) s`, [SITE])).s;
    expect(num(s.total_payable)).toBe(100);
    expect(num(s.site_payout)).toBe(75);       // 100 - 15 commission - 10 booking fee
    expect(num(s.platform_revenue)).toBe(25);
  });
});

describe('booking', () => {
  it('creates a pending booking in an app zone with a frozen price, then confirms payment', async () => {
    const b = (await book(USER_A, 'up16 ab 1234')).rows[0] as any;
    expect(b.status).toBe('pending_payment');
    expect(b.vehicle_plate).toBe('UP16AB1234');
    const zone = await one(db, `select is_app_zone from public.zones where id = $1`, [b.zone_id]);
    expect(zone.is_app_zone).toBe(true);
    const paid = await one(db, `select (public.confirm_booking_payment($1, 'pay_test_1')).*`, [b.id]);
    expect(paid.status).toBe('reserved');
    const pay = await one(db, `select status from public.payments where booking_id = $1`, [b.id]);
    expect(pay.status).toBe('paid');
  });

  it('refuses bookings more than 30 minutes ahead', async () => {
    await expect(book(USER_A, 'UP16AB1234', 720, `now() + interval '45 minutes'`)).rejects.toThrow(/TOO_FAR_AHEAD/);
  });

  it('refuses a second live booking for the same vehicle', async () => {
    await book(USER_A, 'UP16AB1234');
    await expect(book(USER_B, 'UP-16-AB-1234')).rejects.toThrow(/PLATE_ALREADY_BOOKED/);
  });

  it('stops at app zone capacity and frees space when unpaid bookings expire', async () => {
    await db.exec(`update public.zones set total_slots = 1 where site_id = '${SITE}' and is_app_zone`);
    for (const p of ['DL01AA0001', 'DL01AA0002', 'DL01AA0003', 'DL01AA0004']) await book(USER_A, p);
    await expect(book(USER_A, 'DL01AA0005')).rejects.toThrow(/NO_SPACE/);
    const zones = await one(db, `select count(distinct zone_id) n from public.bookings`);
    expect(num(zones.n)).toBe(4);   // spread across the 4 levels

    await db.exec(`update public.bookings set payment_expires_at = now() - interval '1 minute' where vehicle_plate = 'DL01AA0001'`);
    const r = (await one(db, `select public.expire_bookings() r`)).r;
    expect(r.payment_expired).toBe(1);
    const again = (await book(USER_A, 'DL01AA0005')).rows[0] as any;
    expect(again.status).toBe('pending_payment');
  });

  it('marks a paid booking as no-show after the 60-minute hold', async () => {
    const b = (await book(USER_A, 'HR26DK5555')).rows[0] as any;
    await db.query(`select public.confirm_booking_payment($1, 'pay_x')`, [b.id]);
    await db.query(`update public.bookings set hold_until = now() - interval '1 minute' where id = $1`, [b.id]);
    expect((await one(db, `select public.expire_bookings() r`)).r.no_show).toBe(1);
    expect((await one(db, `select status from public.bookings where id = $1`, [b.id])).status).toBe('no_show');
  });

  it('drivers only see their own bookings', async () => {
    await book(USER_A, 'UP16AB1234');
    const mine = await asUser(db, USER_A, `select id from public.bookings`);
    const theirs = await asUser(db, USER_B, `select id from public.bookings`);
    expect(mine.rows.length).toBe(1);
    expect(theirs.rows.length).toBe(0);
  });

  it('drivers cannot call gate or payment functions', async () => {
    await expect(asUser(db, USER_A, `select public.process_gate_event($1, 'G1', 'entry', 'UP16AB1234')`, [SITE]))
      .rejects.toThrow(/permission denied/);
    await expect(asUser(db, USER_A, `select public.expire_bookings()`)).rejects.toThrow(/permission denied/);
  });
});

describe('gates', () => {
  async function reserved(plate: string, minutes = 720) {
    const b = (await book(USER_A, plate, minutes)).rows[0] as any;
    await db.query(`select public.confirm_booking_payment($1, 'pay_x')`, [b.id]);
    return b;
  }

  it('lets a booked car in by plate and leaves walk-ins to the site', async () => {
    const b = await reserved('UP16AB1234');
    const walkIn = (await one(db, `select public.process_gate_event($1, 'G1', 'entry', 'DL3CAB0001') r`, [SITE])).r;
    expect(walkIn.decision).toBe('not_app_booking');
    expect(walkIn.open_barrier).toBeNull();
    const entry = (await one(db, `select public.process_gate_event($1, 'G1', 'entry', 'up 16 ab 1234') r`, [SITE])).r;
    expect(entry).toMatchObject({ decision: 'allow', open_barrier: true, booking_id: b.id });
  });

  it('refuses entry more than 15 minutes early', async () => {
    const b = (await book(USER_A, 'UP16AB1234', 720, `now() + interval '30 minutes'`)).rows[0] as any;
    await db.query(`select public.confirm_booking_payment($1, 'pay_x')`, [b.id]);
    const r = (await one(db, `select public.process_gate_event($1, 'G1', 'entry', null, $2, 'qr') r`, [SITE, b.id])).r;
    expect(r.decision).toBe('too_early');
  });

  it('exit on time completes the booking with no overstay', async () => {
    const b = await reserved('UP16AB1234');
    await db.query(`select public.process_gate_event($1, 'G1', 'entry', null, $2, 'qr')`, [SITE, b.id]);
    const r = (await one(db, `select public.process_gate_event($1, 'G2', 'exit', null, $2, 'qr') r`, [SITE, b.id])).r;
    expect(r.decision).toBe('allow');
    expect(num(r.overstay_fee)).toBe(0);
    expect((await one(db, `select status from public.bookings where id = $1`, [b.id])).status).toBe('completed');
  });

  it('charges overstay at tariff rates and records it for billing', async () => {
    const b = await reserved('UP16AB1234', 720);
    await db.query(`select public.process_gate_event($1, 'G1', 'entry', 'UP16AB1234')`, [SITE]);
    await db.query(`update public.bookings set planned_end_at = now() - interval '120 minutes' where id = $1`, [b.id]);
    const r = (await one(db, `select public.process_gate_event($1, 'G2', 'exit', 'UP16AB1234') r`, [SITE])).r;
    expect(num(r.overstay_fee)).toBe(num(b.parking_fee));   // one more 12-hour window
    const pay = await one(db, `select amount, status from public.payments where booking_id = $1 and kind = 'overstay'`, [b.id]);
    expect(num(pay.amount)).toBe(num(b.parking_fee));
    expect(pay.status).toBe('created');
  });

  it('uses a per-block overstay price and can hold the barrier until paid', async () => {
    await db.exec(`update public.site_settings set overstay_block_price = 30, overstay_exit_policy = 'block_until_paid' where site_id = '${SITE}'`);
    const b = await reserved('UP16AB1234', 60);
    await db.query(`select public.process_gate_event($1, 'G1', 'entry', 'UP16AB1234')`, [SITE]);
    await db.query(`update public.bookings set planned_end_at = now() - interval '130 minutes' where id = $1`, [b.id]);
    const r = (await one(db, `select public.process_gate_event($1, 'G2', 'exit', 'UP16AB1234') r`, [SITE])).r;
    expect(r.decision).toBe('pay_overstay');
    expect(r.open_barrier).toBe(false);
    expect(num(r.overstay_fee)).toBe(90);   // 3 started hours x Rs 30
  });

  it('logs every gate event', async () => {
    await db.query(`select public.process_gate_event($1, 'G1', 'entry', 'DL3CAB0001', null, 'mock')`, [SITE]);
    const e = await one(db, `select decision, source, plate from public.gate_events`);
    expect(e).toMatchObject({ decision: 'not_app_booking', source: 'mock', plate: 'DL3CAB0001' });
  });
});
