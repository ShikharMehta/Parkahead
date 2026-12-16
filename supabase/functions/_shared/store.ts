// Data access used by the handlers. Supabase Edge uses supabase-store.ts;
// the local demo and tests use an embedded Postgres implementation.

export interface BookingRef {
  id: string;
  site_id: string;
  qr_nonce: string;
  status: string;
  planned_end_at: string;
}

export interface GateRef {
  site_id: string;
  code: string;
  direction: 'entry' | 'exit';
}

export interface GateEventInput {
  siteId: string;
  gateCode: string;
  direction: 'entry' | 'exit';
  plate?: string | null;
  bookingId?: string | null;
  source: 'anpr' | 'qr' | 'mock';
}

export interface GateDecision {
  decision: 'allow' | 'not_app_booking' | 'too_early' | 'pay_overstay';
  open_barrier: boolean | null;
  booking_id: string | null;
  zone_id: string | null;
  overstay_fee: number;
}

export interface AuthUser {
  id: string;
  /** The user's access token, for calls that must run as the user. */
  token: string;
}

export interface NewBooking {
  siteId: string;
  plate: string;
  minutes: number;
  startAt: Date;
}

// deno-lint-ignore no-explicit-any
export type Row = Record<string, any>;

export const OPS_FUNCTIONS = [
  'ops_my_sites', 'ops_overview', 'ops_bookings', 'ops_tariffs', 'ops_zones', 'ops_settings',
  'ops_save_tariff', 'ops_update_zone', 'ops_update_settings', 'ops_quote',
] as const;
export type OpsFunction = typeof OPS_FUNCTIONS[number];

export const SERVICE_FUNCTIONS = [
  'pay_prepare', 'pay_attach_order', 'pay_checkout_info', 'pay_mark_paid', 'pay_mark_failed',
  'refunds_pending', 'refund_mark', 'refund_processed', 'expire_bookings', 'purge_old_records',
] as const;
export type ServiceFunction = typeof SERVICE_FUNCTIONS[number];

export interface Store {
  listSites(): Promise<Row[]>;
  quote(siteId: string, minutes: number, startAt: Date): Promise<Row>;
  createBooking(user: AuthUser, b: NewBooking): Promise<string>;
  myBookings(user: AuthUser, id?: string): Promise<Row[]>;
  cancelBooking(user: AuthUser, id: string): Promise<void>;
  confirmPayment(id: string, paymentRef: string): Promise<void>;
  /** Calls one of the operator dashboard's ops_* database functions as the user. */
  ops(user: AuthUser, fn: OpsFunction, args: Record<string, unknown>): Promise<unknown>;
  /** Erases the signed-in driver's personal data (as the driver), then deletes their sign-in. */
  deleteAccount(user: AuthUser): Promise<Row>;
  /** Calls a payment/maintenance database function with the service role. */
  service(fn: ServiceFunction, args: Record<string, unknown>): Promise<unknown>;

  getBooking(id: string): Promise<BookingRef | null>;
  getBookingForUser(id: string, userId: string): Promise<BookingRef | null>;
  getQrGateByKeyHash(hash: string): Promise<GateRef | null>;
  getSiteIntegration(siteId: string): Promise<{ adapter: string; webhook_secret: string } | null>;
  processGateEvent(e: GateEventInput): Promise<GateDecision>;
}
