// Store backed by Supabase. Used by the Edge Functions.
// Gate and payment calls use the service role; driver calls run as the driver.

import type { AuthUser, BookingRef, GateDecision, GateEventInput, GateRef, NewBooking, OpsFunction, Row, ServiceFunction, Store } from './store.ts';

// deno-lint-ignore no-explicit-any
type Client = any;

const BOOKING_COLS = 'id, site_id, qr_nonce, status, planned_end_at';

function check<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data;
}

export class SupabaseStore implements Store {
  db: Client;
  asUser: (token: string) => Client;
  constructor(db: Client, asUser: (token: string) => Client) {
    this.db = db;
    this.asUser = asUser;
  }

  async getBooking(id: string): Promise<BookingRef | null> {
    return check(await this.db.from('bookings').select(BOOKING_COLS).eq('id', id).maybeSingle());
  }

  async getBookingForUser(id: string, userId: string): Promise<BookingRef | null> {
    return check(await this.db.from('bookings').select(BOOKING_COLS).eq('id', id).eq('user_id', userId).maybeSingle());
  }

  async getQrGateByKeyHash(hash: string): Promise<GateRef | null> {
    return check(await this.db.from('gates').select('site_id, code, direction')
      .eq('device_key_hash', hash).eq('kind', 'qr').eq('is_active', true).maybeSingle());
  }

  async getSiteIntegration(siteId: string): Promise<{ adapter: string; webhook_secret: string } | null> {
    return check(await this.db.from('site_integrations').select('adapter, webhook_secret')
      .eq('site_id', siteId).eq('is_active', true).maybeSingle());
  }

  async processGateEvent(e: GateEventInput): Promise<GateDecision> {
    return check(await this.db.rpc('process_gate_event', {
      p_site_id: e.siteId, p_gate_code: e.gateCode, p_direction: e.direction,
      p_plate: e.plate ?? null, p_booking_id: e.bookingId ?? null, p_source: e.source,
    }));
  }

  async listSites(): Promise<Row[]> {
    return check(await this.db.rpc('list_sites'));
  }

  async quote(siteId: string, minutes: number, startAt: Date): Promise<Row> {
    return check(await this.db.rpc('quote_price', {
      p_site_id: siteId, p_duration_minutes: minutes, p_start_at: startAt.toISOString(),
    }));
  }

  async createBooking(user: AuthUser, b: NewBooking): Promise<string> {
    const row = check(await this.asUser(user.token).rpc('create_booking', {
      p_site_id: b.siteId, p_vehicle_plate: b.plate, p_duration_minutes: b.minutes, p_start_at: b.startAt.toISOString(),
    }));
    return (Array.isArray(row) ? row[0] : row).id;
  }

  async myBookings(user: AuthUser, id?: string): Promise<Row[]> {
    return check(await this.asUser(user.token).rpc('my_bookings', { p_booking_id: id ?? null }));
  }

  async cancelBooking(user: AuthUser, id: string): Promise<void> {
    check(await this.asUser(user.token).rpc('cancel_booking', { p_booking_id: id }));
  }

  async confirmPayment(id: string, paymentRef: string): Promise<void> {
    check(await this.db.rpc('confirm_booking_payment', { p_booking_id: id, p_provider_payment_id: paymentRef }));
  }

  async ops(user: AuthUser, fn: OpsFunction, args: Record<string, unknown>): Promise<unknown> {
    return check(await this.asUser(user.token).rpc(fn, args));
  }

  async service(fn: ServiceFunction, args: Record<string, unknown>): Promise<unknown> {
    return check(await this.db.rpc(fn, args));
  }

  async deleteAccount(user: AuthUser): Promise<Row> {
    const summary = check(await this.asUser(user.token).rpc('delete_my_data')) as Row;
    const { error } = await this.db.auth.admin.deleteUser(user.id);
    if (error) throw new Error(error.message);
    return summary;
  }
}
