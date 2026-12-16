'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MODE } from '@/lib/auth';
import { duration, rupees } from '@/lib/format';

// Hosted Razorpay checkout. The driver app opens this page with a short-lived link (?t=...).
// It works the same on Android, iOS and web, and needs no sign-in.

const API = MODE === 'supabase' ? process.env.NEXT_PUBLIC_SUPABASE_URL ?? '' : '';
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

interface Info {
  key_id: string;
  order_id: string;
  amount_paise: number;
  currency: string;
  kind: 'booking' | 'overstay';
  status: string;
  booking_status: string;
  site_name: string;
  vehicle_plate: string;
  duration_minutes: number;
}

type State =
  | { step: 'loading' }
  | { step: 'ready'; info: Info }
  | { step: 'paying'; info: Info }
  | { step: 'done'; info: Info; late: boolean }
  | { step: 'error'; message: string };

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open(): void; on(event: string, cb: (r: unknown) => void): void };
  }
}

async function call(path: string, init?: RequestInit) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (ANON) headers.apikey = ANON;
  const res = await fetch(`${API}/functions/v1/app-api${path}`, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `http_${res.status}`);
  return data;
}

function loadCheckoutJs(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('checkout_unavailable'));
    document.body.appendChild(s);
  });
}

const MESSAGES: Record<string, string> = {
  link_expired: 'This payment link has expired. Go back to the ParkAhead app and tap Pay again.',
  payment_not_found: 'We could not find this payment. Go back to the ParkAhead app and try again.',
  payments_unavailable: 'Online payment is not switched on yet.',
  checkout_unavailable: 'Could not load Razorpay. Check your internet connection and refresh.',
  bad_signature: 'We could not confirm this payment. If money was taken, it will be refunded automatically.',
};

export default function PayPage() {
  const [state, setState] = useState<State>({ step: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);
  const token = useRef('');
  const opened = useRef(false);

  const open = useCallback(async (info: Info) => {
    setNotice(null);
    setState({ step: 'paying', info });
    try {
      await loadCheckoutJs();
    } catch {
      setState({ step: 'error', message: MESSAGES.checkout_unavailable });
      return;
    }
    const rzp = new window.Razorpay!({
      key: info.key_id,
      order_id: info.order_id,
      amount: info.amount_paise,
      currency: info.currency,
      name: 'ParkAhead',
      description: info.kind === 'overstay' ? `Overstay at ${info.site_name}` : `Parking at ${info.site_name}`,
      notes: { vehicle: info.vehicle_plate },
      theme: { color: '#0f766e' },
      handler: async (r: { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }) => {
        try {
          const res = await call('/checkout/verify', { method: 'POST', body: JSON.stringify({ t: token.current, ...r }) });
          setState({ step: 'done', info, late: res.result === 'refund_queued' });
        } catch (e) {
          setState({ step: 'error', message: MESSAGES[(e as Error).message] ?? 'Payment received, but we could not confirm it yet. Your ticket will update in a minute.' });
        }
      },
      modal: {
        ondismiss: () => {
          setState({ step: 'ready', info });
          setNotice('Payment not completed. You can try again.');
        },
      },
    });
    rzp.on('payment.failed', () => setNotice('The payment failed. Try again or choose another method.'));
    rzp.open();
  }, []);

  useEffect(() => {
    token.current = new URLSearchParams(window.location.search).get('t') ?? '';
    if (!token.current) {
      setState({ step: 'error', message: MESSAGES.link_expired });
      return;
    }
    call(`/checkout/info?t=${encodeURIComponent(token.current)}`)
      .then((info: Info) => {
        if (info.status === 'paid') {
          setState({ step: 'done', info, late: false });
        } else {
          setState({ step: 'ready', info });
          if (!opened.current) {
            opened.current = true;
            open(info);
          }
        }
      })
      .catch((e) => setState({ step: 'error', message: MESSAGES[e.message] ?? 'Something went wrong. Please try again.' }));
  }, [open]);

  return (
    <div className="pay">
      <div className="pay-card">
        <div className="brand dark"><span className="logo">P</span> ParkAhead</div>
        {state.step === 'loading' && <p className="muted center">Loading your payment…</p>}
        {state.step === 'error' && <p className="error center">{state.message}</p>}
        {(state.step === 'ready' || state.step === 'paying') && (
          <>
            <Summary info={state.info} />
            {notice && <p className="error center">{notice}</p>}
            <button className="primary big" disabled={state.step === 'paying'} onClick={() => open(state.info)}>
              {state.step === 'paying' ? 'Opening Razorpay…' : `Pay ${rupees(state.info.amount_paise / 100)}`}
            </button>
            <p className="muted small center">Secure payment by Razorpay: UPI, cards, net banking and wallets.</p>
          </>
        )}
        {state.step === 'done' && (
          <div className="center">
            <div className="tick" aria-hidden>✓</div>
            <h1>{state.late ? 'Payment received, but too late' : 'Payment received'}</h1>
            <p className="muted">
              {state.late
                ? 'Your booking had already expired, so we are refunding the full amount. It reaches your account in 5–7 working days.'
                : state.info.kind === 'overstay'
                  ? 'Thanks. The exit gate will open for your car.'
                  : 'Your space is booked. Go back to the ParkAhead app to see your ticket.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function Summary({ info }: { info: Info }) {
  return (
    <div className="pay-summary">
      <div className="muted small">{info.kind === 'overstay' ? 'Overstay charge' : 'Parking booking'}</div>
      <div className="pay-amount">{rupees(info.amount_paise / 100)}</div>
      <div>{info.site_name}</div>
      <div className="muted">
        <span className="mono">{info.vehicle_plate}</span>
        {info.kind === 'booking' && ` · ${duration(info.duration_minutes)}`}
      </div>
    </div>
  );
}
