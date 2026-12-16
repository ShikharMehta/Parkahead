import type { Auth } from './auth';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, detail?: string) {
    super(friendly(code, detail));
    this.status = status;
    this.code = code;
  }
}

const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You do not have access to this.',
  FORBIDDEN_COMMERCIAL: 'Only ParkAhead can change the booking fee and commission.',
  ZONE_HAS_BOOKINGS: 'This zone has live bookings right now.',
  NEED_BASE_TARIFF: 'Keep at least one active price that applies every day, all day.',
  INVALID_SETTING: 'One of the values is out of range.',
  INVALID_ZONE: 'Check the zone values.',
  unauthorized: 'Please sign in again.',
  network: 'Cannot reach the ParkAhead server.',
};

function friendly(code: string, detail?: string) {
  if (code === 'INVALID_TARIFF' && detail) return detail.charAt(0).toUpperCase() + detail.slice(1) + '.';
  if (code === 'ZONE_HAS_BOOKINGS' && detail) return `This zone has live bookings: ${detail}.`;
  return MESSAGES[code] ?? `Something went wrong (${code}).`;
}

export async function api<T = unknown>(auth: Auth, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${auth.apiBase}/functions/v1/operator-api${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(await auth.headers()) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `http_${res.status}`, data?.detail);
  return data as T;
}

export interface SiteRef {
  id: string;
  name: string;
  city: string;
  timezone: string;
  role: 'owner' | 'manager' | 'viewer' | 'admin';
}

export interface ZoneAvailability {
  zone_id: string;
  zone_code: string;
  level_name: string;
  capacity: number;
  held: number;
  free: number;
}

export interface GateEvent {
  id: number;
  created_at: string;
  gate_code: string;
  direction: string;
  plate: string | null;
  source: string;
  decision: string;
}

export interface Overview {
  day: string;
  bookings: number;
  collected: number;
  site_payout: number;
  platform_revenue: number;
  no_shows: number;
  overstay_billed: number;
  overstay_site: number;
  parked_now: number;
  reserved_now: number;
  hourly: number[];
  zones: ZoneAvailability[];
  events: GateEvent[];
}

export interface BookingRow {
  id: string;
  vehicle_plate: string;
  status: string;
  zone: string;
  start_at: string;
  planned_end_at: string;
  entered_at: string | null;
  exited_at: string | null;
  duration_minutes: number;
  total_payable: number;
  site_payout: number;
  platform_revenue: number;
  overstay_fee: number;
  created_at: string;
}

export interface Tariff {
  id?: string;
  name: string;
  mode: 'flat_window' | 'hourly';
  config: {
    price?: number;
    window_minutes?: number;
    repeat?: boolean;
    slabs?: Array<{ minutes?: number; price?: number; per_hour?: number }>;
    daily_cap?: number;
    free_minutes?: number;
    multiplier?: number;
  };
  zone_type: string | null;
  days_of_week: number[] | null;
  start_time: string | null;
  end_time: string | null;
  priority: number;
  is_active: boolean;
}

export interface Zone {
  id: string;
  code: string;
  level: string;
  level_ordinal: number;
  total_slots: number;
  is_app_zone: boolean;
  zone_type: string;
  is_active: boolean;
  held: number;
}

export type Settings = Record<string, number | string | boolean | null> & {
  can_edit: boolean;
  can_edit_commercial: boolean;
};
