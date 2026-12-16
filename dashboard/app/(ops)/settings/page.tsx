'use client';

import { useEffect, useState } from 'react';
import { useSite } from '@/components/Shell';
import type { Settings } from '@/lib/api';
import { rupees } from '@/lib/format';

type Field = { key: string; label: string; unit?: string; help?: string; kind?: 'number' | 'money' | 'select' | 'text'; options?: [string, string][]; optional?: boolean; placeholder?: string };

const RULES: Field[] = [
  { key: 'max_advance_minutes', label: 'Book up to', unit: 'min ahead' },
  { key: 'hold_minutes', label: 'Hold the space for', unit: 'min after arrival time', help: 'After this a booking is a no-show and the space is released.' },
  { key: 'early_entry_minutes', label: 'Allow entry up to', unit: 'min early' },
  { key: 'payment_timeout_minutes', label: 'Payment window', unit: 'min' },
  { key: 'no_show_refund_pct', label: 'Refund on no-show', unit: '%' },
];

const OVERSTAY: Field[] = [
  { key: 'overstay_grace_minutes', label: 'Grace period', unit: 'min', help: 'Free minutes past the booked end.' },
  { key: 'overstay_block_price', label: 'Price per block', kind: 'money', optional: true, help: 'Leave empty to charge extra time at your normal prices.' },
  { key: 'overstay_block_minutes', label: 'Block length', unit: 'min' },
  {
    key: 'overstay_exit_policy', label: 'At the exit', kind: 'select',
    options: [['allow_and_bill', 'Open the barrier and bill the driver'], ['block_until_paid', 'Keep the barrier shut until paid']],
  },
];

const COMMERCIAL: Field[] = [
  { key: 'booking_fee', label: 'Booking fee', kind: 'money' },
  { key: 'booking_fee_payer', label: 'Booking fee paid by', kind: 'select', options: [['driver', 'Driver (added to the price)'], ['site', 'Mall (taken from its share)']] },
  { key: 'commission_pct', label: 'Commission', unit: '% of the parking fee' },
  { key: 'min_commission', label: 'Minimum commission', kind: 'money' },
  { key: 'max_commission', label: 'Maximum commission', kind: 'money', optional: true },
  {
    key: 'razorpay_account_id', label: 'Mall Razorpay account', kind: 'text', optional: true, placeholder: 'acc_…',
    help: "The mall's Razorpay Route linked account. Its share of each payment is sent here automatically.",
  },
];

export default function SettingsPage() {
  const { call } = useSite();
  const [s, setS] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call<Settings>('GET', '/settings').then(setS).catch((e) => setError(e.message));
  }, [call]);

  if (!s) return error ? <div className="alert">{error}</div> : <div className="muted">Loading…</div>;

  const save = async (patch: Record<string, unknown>) => setS(await call<Settings>('PATCH', '/settings', patch));

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="muted">Changes apply to new bookings. Bookings already made keep the terms they were made with.</p>
        </div>
      </header>
      <Section title="Booking rules" fields={RULES} settings={s} editable={s.can_edit} onSave={save} />
      <Section title="Overstay" fields={OVERSTAY} settings={s} editable={s.can_edit} onSave={save} />
      <Section
        title="ParkAhead terms"
        note={s.can_edit_commercial ? 'You are a ParkAhead admin: changes apply to this site only.' : 'Set in your agreement with ParkAhead. Contact ParkAhead to change them.'}
        fields={COMMERCIAL}
        settings={s}
        editable={s.can_edit_commercial}
        onSave={save}
        summary={(() => {
          const max = s.max_commission === null ? Infinity : Number(s.max_commission);
          const c = Math.min(70, max, Math.max(Number(s.min_commission), Math.round(Number(s.commission_pct) * 70) / 100));
          return `On a ${rupees(70)} parking fee: ${rupees(c)} commission and a ${rupees(Number(s.booking_fee))} booking fee.`;
        })()}
      />
    </>
  );
}

function Section({ title, note, summary, fields, settings, editable, onSave }: {
  title: string; note?: string; summary?: string; fields: Field[]; settings: Settings; editable: boolean;
  onSave(p: Record<string, unknown>): Promise<void>;
}) {
  const initial = () => Object.fromEntries(fields.map((f) => [f.key, settings[f.key] === null ? '' : String(settings[f.key])]));
  const [draft, setDraft] = useState<Record<string, string>>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setDraft(initial()), [settings]);

  const changed = fields.filter((f) => draft[f.key] !== (settings[f.key] === null ? '' : String(settings[f.key])));

  async function save() {
    setBusy(true);
    setMsg(null);
    const patch = Object.fromEntries(changed.map((f) => {
      const v = draft[f.key];
      if (f.kind === 'select') return [f.key, v];
      if (f.kind === 'text') return [f.key, v.trim() === '' ? null : v.trim()];
      return [f.key, v.trim() === '' ? null : Number(v)];
    }));
    try {
      await onSave(patch);
      setMsg({ ok: true, text: 'Saved.' });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>{title}</h2>
      {note && <p className="muted small">{note}</p>}
      <div className="settings-grid">
        {fields.map((f) => (
          <label key={f.key}>
            <span>{f.label}</span>
            {f.kind === 'text' ? (
              <input value={draft[f.key]} disabled={!editable} placeholder={f.placeholder}
                onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
            ) : f.kind === 'select' ? (
              <select value={draft[f.key]} disabled={!editable} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                {f.options!.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            ) : (
              <span className="inline">
                {f.kind === 'money' && <span className="muted">₹</span>}
                <input type="number" min={0} step="any" value={draft[f.key]} disabled={!editable}
                  placeholder={f.optional ? 'none' : ''} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
                {f.unit && <span className="muted small">{f.unit}</span>}
              </span>
            )}
            {f.help && <span className="muted small">{f.help}</span>}
          </label>
        ))}
      </div>
      {summary && <p className="muted small">{summary}</p>}
      {editable && (
        <div className="actions">
          {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
          <button className="primary" disabled={busy || changed.length === 0} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button>
        </div>
      )}
    </section>
  );
}
