// Store backed by the embedded Postgres, for tests and the local demo.

import type { PGlite } from '@electric-sql/pglite';
import type { BookingRef, GateDecision, GateEventInput, GateRef, Store } from '../supabase/functions/_shared/store.ts';

const BOOKING_COLS = `id, site_id, qr_nonce, status::text as status, to_char(planned_end_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as planned_end_at`;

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
}
