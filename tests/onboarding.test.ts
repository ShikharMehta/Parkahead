import { describe, it, expect, beforeEach } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { freshDb, asUser, USER_A, USER_ADMIN, USER_OPS } from '../dev/db.ts';

let db: PGlite;
beforeEach(async () => { db = await freshDb(); }, 60_000);

const one = async (sql: string, params: unknown[] = []) => (await db.query<any>(sql, params)).rows[0];

const SITE_JSON = {
  name: 'Max Hospital Saket', slug: 'max-saket', city: 'New Delhi', address: 'Press Enclave Road', latitude: 28.5276, longitude: 77.2117,
  levels: [
    { name: 'B1', zones: [{ code: 'B1-A', slots: 40, app_zone: true }, { code: 'B1-B', slots: 60 }] },
    { name: 'B2', zones: [{ code: 'B2-A', slots: 50, app_zone: true, type: 'accessible' }] },
  ],
  tariff: { name: 'Standard', mode: 'hourly', config: { slabs: [{ minutes: 60, price: 30 }, { per_hour: 20 }], daily_cap: 150 } },
};

describe('onboarding a real site', () => {
  it('creates the site, its zones, settings, price and a webhook secret', async () => {
    const r = (await one(`select public.admin_create_site($1) r`, [JSON.stringify(SITE_JSON)])).r;
    expect(r.webhook_secret).toMatch(/^[0-9a-f]{64}$/);
    const site = await one(`select * from public.list_sites() where name = 'Max Hospital Saket'`);
    expect(site).toMatchObject({ app_capacity: 90, app_free: 90, hold_minutes: 60 });
    const q = (await one(`select public.quote_price($1, 150) q`, [r.site_id])).q;
    expect(Number(q.parking_fee)).toBe(70);   // 30 + 2 started hours x 20
    const integ = await one(`select adapter, webhook_secret from public.site_integrations where site_id = $1`, [r.site_id]);
    expect(integ).toEqual({ adapter: 'mock', webhook_secret: r.webhook_secret });
  });

  it('refuses a site with no price, a duplicate slug, or no levels', async () => {
    const { tariff, ...noTariff } = SITE_JSON;
    await expect(db.query(`select public.admin_create_site($1)`, [JSON.stringify(noTariff)])).rejects.toThrow(/INVALID_SITE/);
    await db.query(`select public.admin_create_site($1)`, [JSON.stringify(SITE_JSON)]);
    await expect(db.query(`select public.admin_create_site($1)`, [JSON.stringify(SITE_JSON)])).rejects.toThrow(/INVALID_SITE/);
    await expect(db.query(`select public.admin_create_site($1)`, [JSON.stringify({ ...SITE_JSON, slug: 'x', levels: [] })])).rejects.toThrow(/INVALID_SITE/);
  });

  it('invites staff by email before they sign up, and links them on first sign-in', async () => {
    const { r } = await one(`select public.admin_create_site($1) r`, [JSON.stringify(SITE_JSON)]);
    expect((await one(`select public.admin_add_member($1, 'Manager@MaxHealth.in', 'manager') v`, [r.site_id])).v).toBe('invited');
    const newUser = '99999999-9999-4999-8999-999999999999';
    await db.query(`insert into auth.users (id, email) values ($1, 'manager@maxhealth.in')`, [newUser]);
    const sites = (await asUser(db, newUser, `select public.ops_my_sites() s`)).rows[0] as any;
    expect(sites.s).toEqual([expect.objectContaining({ name: 'Max Hospital Saket', role: 'manager' })]);
    expect((await one(`select role from public.profiles where id = $1`, [newUser])).role).toBe('operator');
  });

  it('adds an existing user straight away', async () => {
    const { r } = await one(`select public.admin_create_site($1) r`, [JSON.stringify(SITE_JSON)]);
    await db.query(`update auth.users set email = 'ops@dlf.in' where id = $1`, [USER_OPS]);
    expect((await one(`select public.admin_add_member($1, 'ops@dlf.in', 'viewer') v`, [r.site_id])).v).toBe('added');
  });

  it('issues a QR scanner key that works at the gate, shown once', async () => {
    const { r } = await one(`select public.admin_create_site($1) r`, [JSON.stringify(SITE_JSON)]);
    const key = (await one(`select public.admin_create_qr_gate($1, 'q1-entry', 'entry') k`, [r.site_id])).k;
    expect(key).toMatch(/^gk_[0-9a-f]{64}$/);
    const gate = await one(`select code, device_key_hash from public.gates where site_id = $1`, [r.site_id]);
    expect(gate.code).toBe('Q1-ENTRY');
    expect(gate.device_key_hash).not.toContain(key);
    expect((await one(`select encode(sha256(convert_to($1, 'UTF8')), 'hex') = $2 ok`, [key, gate.device_key_hash])).ok).toBe(true);
  });

  it('is open to ParkAhead admins only', async () => {
    await expect(asUser(db, USER_OPS, `select public.admin_create_site($1)`, [JSON.stringify(SITE_JSON)])).rejects.toThrow(/FORBIDDEN/);
    await expect(asUser(db, USER_A, `select public.admin_add_member($1, 'x@y.z')`, ['11111111-1111-4111-8111-111111111111'])).rejects.toThrow(/FORBIDDEN/);
    const r = (await asUser(db, USER_ADMIN, `select public.admin_create_site($1) r`, [JSON.stringify(SITE_JSON)])).rows[0] as any;
    expect(r.r.site_id).toBeTruthy();
  });

  it('bootstraps the first ParkAhead admin from the SQL editor', async () => {
    await db.query(`update auth.users set email = 'shikhar@example.com' where id = $1`, [USER_A]);
    await db.query(`select public.admin_make_platform_admin('Shikhar@Example.com')`);
    expect((await one(`select role from public.profiles where id = $1`, [USER_A])).role).toBe('admin');
  });
});
