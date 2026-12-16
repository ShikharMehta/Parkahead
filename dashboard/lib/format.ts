const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const paise = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹80, ₹59.50: paise only when there are any. */
export const rupees = (v: number | string | null | undefined) => {
  const n = Number(v ?? 0);
  return Number.isInteger(Math.round(n * 100) / 100) ? whole.format(n) : paise.format(n);
};

export function time(iso: string | null, tz = 'Asia/Kolkata') {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: tz });
}

export function dayTime(iso: string | null, tz = 'Asia/Kolkata') {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz });
}

export function duration(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h} hr${h === 1 ? '' : 's'}${m ? ` ${m} min` : ''}`;
}

export const STATUS_LABEL: Record<string, string> = {
  pending_payment: 'Awaiting payment',
  reserved: 'Booked',
  active: 'Parked',
  completed: 'Completed',
  no_show: 'No-show',
  cancelled: 'Cancelled',
  payment_expired: 'Payment timed out',
};

export const DECISION_LABEL: Record<string, string> = {
  allow: 'Opened',
  not_app_booking: 'Walk-in',
  too_early: 'Too early',
  pay_overstay: 'Overstay to pay',
};

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function todayIn(tz: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
}
