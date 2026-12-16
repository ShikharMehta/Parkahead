// Store backed by the embedded Postgres, for tests and the local demo.

import type { PGlite } from '@electric-sql/pglite';
import type { AuthUser, BookingRef, GateDecision, GateEventInput, GateRef, NewBooking, OpsFunction, Row, ServiceFunction, Store } from '../supabase/functions/_shared/store.ts';
import { OPS_FUNCTIONS, SERVICE_FUNCTIONS } from '../supabase/functions/_shared/store.ts';
import { asUser } from './db.ts';

const BOOKING_COLS = `id, site_id, qr_nonce, status::text as status, to_char(planned_end_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as planned_end_at`;

function callSql(fn: string, args: Record<string, unknown>) {
  const keys = Object.keys(args).filter((k) => /^p_[a-z_]+$/.test(k));
  const params = keys.map((k) => {
    const v = args[k];
    return v !== null && typeof v === 'object' ? JSON.stringify(v) : v ?? null;
  });
  const named = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
  return { sql: `select public.${fn}(${named}) as r`, params };
}

export class PgliteStore implements Store {
  db: PGlite;
  constructor(db: PGlite) {
    this.db = db;
  }

  async getBooking(id: string): Promise<BookingRef | null> {
    const r = await this.db.query<BookingRef>(`select ${BOOKING_COLS} from public.bookings where id = $1`, [id]);
    return r.rows[0] ?? null;
  }

  async getBookingForUser(id: string, userId: string): Promise<BookingRef | null> {
    const r = await this.db.query<BookingRef>(
      `select ${BOOKING_COLS} from public.bookings where id = $1 and user_id = $2`, [id, userId]);
    return r.rows[0] ?? null;
  }

  async getQrGateByKeyHash(hash: string): Promise<GateRef | null> {
    const r = await this.db.query<GateRef>(
      `select site_id, code, direction from public.gates where device_key_hash = $1 and kind = 'qr' and is_active`, [hash]);
    return r.rows[0] ?? null;
  }

  async getSiteIntegration(siteId: string) {
    const r = await this.db.query<{ adapter: string; webhook_secret: string }>(
      `select adapter, webhook_secret from public.site_integrations where site_id = $1 and is_active`, [siteId]);
    return r.rows[0] ?? null;
  }

  async processGateEvent(e: GateEventInput): Promise<GateDecision> {
    const r = await this.db.query<{ r: GateDecision }>(
      `select public.process_gate_event($1, $2, $3, $4, $5, $6) as r`,
      [e.siteId, e.gateCode, e.direction, e.plate ?? null, e.bookingId ?? null, e.source]);
    const d = r.rows[0].r;
    return { ...d, overstay_fee: Number(d.overstay_fee) };
  }

  async listSites(): Promise<Row[]> {
    return (await this.db.query<Row>(`select * from public.list_sites()`)).rows;
  }

  async quote(siteId: string, minutes: number, startAt: Date): Promise<Row> {
    const r = await this.db.query<{ q: Row }>(`select public.quote_price($1, $2, $3) as q`, [siteId, minutes, startAt.toISOString()]);
    return r.rows[0].q;
  }

  async createBooking(user: AuthUser, b: NewBooking): Promise<string> {
    const r = await asUser<{ id: string }>(this.db, user.id, `select id from public.create_booking($1, $2, $3, $4)`,
      [b.siteId, b.plate, b.minutes, b.startAt.toISOString()]);
    return r.rows[0].id;
  }

  async myBookings(user: AuthUser, id?: string): Promise<Row[]> {
    return (await asUser<Row>(this.db, user.id, `select * from public.my_bookings($1)`, [id ?? null])).rows;
  }

  async cancelBooking(user: AuthUser, id: string): Promise<void> {
    await asUser(this.db, user.id, `select public.cancel_booking($1)`, [id]);
  }

  async confirmPayment(id: string, paymentRef: string): Promise<void> {
    await this.db.query(`select public.confirm_booking_payment($1, $2)`, [id, paymentRef]);
  }

  async ops(user: AuthUser, fn: OpsFunction, args: Record<string, unknown>): Promise<unknown> {
    if (!OPS_FUNCTIONS.includes(fn)) throw new Error('UNKNOWN_FUNCTION');
    const { sql, params } = callSql(fn, args);
    const r = await asUser<{ r: unknown }>(this.db, user.id, sql, params);
    return r.rows[0].r;
  }

  async service(fn: ServiceFunction, args: Record<string, unknown>): Promise<unknown> {
    if (!SERVICE_FUNCTIONS.includes(fn)) throw new Error('UNKNOWN_FUNCTION');
    const { sql, params } = callSql(fn, args);
    const r = await this.db.query<{ r: unknown }>(sql, params);
    return r.rows[0]?.r ?? null;
  }

  async deleteAccount(user: AuthUser): Promise<Row> {
    const r = await asUser<{ r: Row }>(this.db, user.id, `select public.delete_my_data() as r`);
    await this.db.query(`delete from auth.users where id = $1`, [user.id]);
    return r.rows[0].r;
  }
}
