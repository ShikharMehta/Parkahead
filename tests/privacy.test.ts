import { describe, it, expect, beforeEach } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { freshDb, asUser, one, SITE, USER_A, USER_B } from './helpers';
import { PgliteStore } from '../dev/pglite-store.ts';

let db: PGlite;
beforeEach(async () => { db = await freshDb(); }, 60_000);

describe('deleting my data', () => {
  it('refuses while a booking is live, then anonymises history and removes the sign-in', async () => {
    const b = (await asUser(db, USER_A, `select * from public.create_booking($1, 'UP16AB1234', 120, now() + interval '10 minutes')`, [SITE])).rows[0];
    await db.query(`select public.confirm_booking_payment($1, 'pay_1')`, [b.id]);
    await expect(asUser(db, USER_A, `select public.delete_my_data()`)).rejects.toThrow(/LIVE_BOOKING/);

    await db.query(`update public.bookings set status = 'completed' where id = $1`, [b.id]);
    await db.query(`insert into public.gate_events (site_id, gate_code, source, booking_id, plate, direction, decision)
                    select site_id, 'G1-ENTRY', 'anpr', id, vehicle_plate, 'entry', 'allowed' from public.bookings where id = $1`, [b.id]);
    const store = new PgliteStore(db);
    const r = await store.deleteAccount({ id: USER_A, token: 't' } as any);
    expect(r.bookings_anonymised).toBe(1);

    const row = (await db.query<any>(`select user_id, vehicle_plate, total_payable from public.bookings where id = $1`, [b.id])).rows[0];
    expect(row).toMatchObject({ user_id: null, vehicle_plate: 'DELETED' });
    expect(Number(row.total_payable)).toBeGreaterThan(0);   // money record kept
    expect((await db.query(`select 1 from public.gate_events where booking_id = $1 and plate is not null`, [b.id])).rows).toHaveLength(0);
    expect((await db.query(`select 1 from auth.users where id = $1`, [USER_A])).rows).toHaveLength(0);
    expect((await db.query(`select 1 from public.profiles where id = $1`, [USER_A])).rows).toHaveLength(0);
  });

  it('leaves other drivers alone and cannot be run by the anonymous role', async () => {
    const b = (await asUser(db, USER_B, `select * from public.create_booking($1, 'DL01CD5678', 120, now() + interval '10 minutes')`, [SITE])).rows[0];
    await asUser(db, USER_A, `select public.delete_my_data()`);
    expect((await db.query<any>(`select user_id from public.bookings where id = $1`, [b.id])).rows[0].user_id).toBe(USER_B);
    await expect(db.exec(`set role anon; select public.delete_my_data();`).finally(() => db.exec('reset role')))
      .rejects.toThrow(/permission denied/);
  });
});

describe('retention', () => {
  it('deletes walk-in gate reads older than 90 days, keeps the rest', async () => {
    await db.query(`insert into public.gate_events (site_id, gate_code, source, plate, direction, decision, created_at) values
      ($1, 'G1-ENTRY', 'anpr', 'OLD1', 'entry', 'ignored', now() - interval '91 days'),
      ($1, 'G1-ENTRY', 'anpr', 'NEW1', 'entry', 'ignored', now() - interval '5 days')`, [SITE]);
    const r = (await one(db, `select public.purge_old_records() r`)).r;
    expect(r.walk_in_gate_events_deleted).toBe(1);
    const left = (await db.query<any>(`select plate from public.gate_events where plate in ('OLD1','NEW1')`)).rows.map((x) => x.plate);
    expect(left).toEqual(['NEW1']);
  });
});
