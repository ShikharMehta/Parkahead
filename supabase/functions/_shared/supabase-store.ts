// Store backed by Supabase (service role). Used by the Edge Functions.

import type { BookingRef, GateDecision, GateEventInput, GateRef, Store } from './store.ts';

// deno-lint-ignore no-explicit-any
type Client = any;

const BOOKING_COLS = 'id, site_id, qr_nonce, status, planned_end_at';

export class SupabaseStore implements Store {
  db: Client;
  constructor(db: Client) {
    this.db = db;
  }

  async getBooking(id: string): Promise<BookingRef | null> {
    const { data, error } = await this.db.from('bookings').select(BOOKING_COLS).eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  }

  async getBookingForUser(id: string, userId: string): Promise<BookingRef | null> {
    const { data, error } = await this.db.from('bookings').select(BOOKING_COLS)
      .eq('id', id).eq('user_id', userId).maybeSingle();
    if (error) throw error;
    return data;
  }

  async getQrGateByKeyHash(hash: string): Promise<GateRef | null> {
    const { data, error } = await this.db.from('gates').select('site_id, code, direction')
      .eq('device_key_hash', hash).eq('kind', 'qr').eq('is_active', true).maybeSingle();
    if (error) throw error;
    return data;
  }

  async getSiteIntegration(siteId: string) {
    const { data, error } = await this.db.from('site_integrations').select('adapter, webhook_secret')
      .eq('site_id', siteId).eq('is_active', true).maybeSingle();
    if (error) throw error;
    return data;
  }

  async processGateEvent(e: GateEventInput): Promise<GateDecision> {
    const { data, error } = await this.db.rpc('process_gate_event', {
      p_site_id: e.siteId, p_gate_code: e.gateCode, p_direction: e.direction,
      p_plate: e.plate ?? null, p_booking_id: e.bookingId ?? null, p_source: e.source,
    });
    if (error) throw new Error(error.message);
    return data;
  }
}
