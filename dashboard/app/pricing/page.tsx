'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSite } from '@/components/Shell';
import type { Tariff } from '@/lib/api';
import { DAYS, duration, rupees } from '@/lib/format';

const PREVIEW = [60, 120, 240, 720, 1440];
const ZONE_TYPES = ['standard', 'ev', 'accessible', 'covered', 'premium'];

function describe(t: Tariff) {
  const c = t.config;
  let rule: string;
  if (t.mode === 'flat_window') {
    rule = `${rupees(c.price ?? 0)} per ${duration(c.window_minutes ?? 0)}`;
    if (c.repeat === false) rule += ', once';
  } else {
    const slabs = c.slabs ?? [];
    const opening = slabs.filter((s) => s.per_hour === undefined).map((s) => `${rupees(s.price ?? 0)} for ${duration(s.minutes ?? 0)}`);
    const per = slabs.find((s) => s.per_hour !== undefined);
    rule = [...opening, per ? `then ${rupees(per.per_hour ?? 0)}/hr` : ''].filter(Boolean).join(', ');
    if (c.daily_cap) rule += `, max ${rupees(c.daily_cap)}/day`;
  }
  if (c.free_minutes) rule = `First ${duration(c.free_minutes)} free, then ${rule}`;
  if (c.multiplier && c.multiplier !== 1) rule += ` × ${c.multiplier}`;
  return rule;
}

function when(t: Tariff) {
  const days = t.days_of_week ? (t.days_of_week.length === 7 ? 'Every day' : t.days_of_week.map((d) => DAYS[d]).join(', ')) : 'Every day';
  const hours = t.start_time && t.end_time ? `${t.start_time.slice(0, 5)}–${t.end_time.slice(0, 5)}` : 'all day';
  const zone = t.zone_type ? `, ${t.zone_type} zones` : '';
  return `${days}, ${hours}${zone}`;
}

const blank = (): Tariff => ({
  name: '', mode: 'flat_window', config: { price: 70, window_minutes: 720, repeat: true },
  zone_type: null, days_of_week: null, start_time: null, end_time: null, priority: 10, is_active: true,
});

export default function PricingPage() {
  const { call, canEdit } = useSite();
  const [tariffs, setTariffs] = useState<Tariff[] | null>(null);
  const [prices, setPrices] = useState<Record<number, { fee: number; total: number; name: string }>>({});
  const [editing, setEditing] = useState<Tariff | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setTariffs(await call<Tariff[]>('GET', '/tariffs'));
      const quotes = await Promise.all(PREVIEW.map((m) =>
        call<{ parking_fee: number; total_payable: number; tariff_name: string }>('GET', `/quote?minutes=${m}`)));
      setPrices(Object.fromEntries(quotes.map((q, i) => [PREVIEW[i], { fee: q.parking_fee, total: q.total_payable, name: q.tariff_name }])));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [call]);

  useEffect(() => { load(); }, [load]);

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Pricing</h1>
          <p className="muted">The highest-priority active price that matches the day, time and zone type applies.</p>
        </div>
        {canEdit && <button className="primary" onClick={() => setEditing(blank())}>Add a price</button>}
      </header>
      {error && <div className="alert">{error}</div>}

      <section className="card">
        <h2>What drivers pay right now</h2>
        <div className="price-strip">
          {PREVIEW.map((m) => (
            <div key={m} className="price-cell">
              <div className="muted small">{duration(m)}</div>
              <div className="price">{prices[m] ? rupees(prices[m].fee) : '…'}</div>
              <div className="muted small">{prices[m] ? `${rupees(prices[m].total)} with booking fee` : ''}</div>
            </div>
          ))}
        </div>
        {prices[60] && <p className="muted small">Using “{prices[60].name}”.</p>}
      </section>

      <section className="card flush">
        <table>
          <thead><tr><th>Name</th><th>Price</th><th>Applies</th><th className="num">Priority</th><th>Status</th><th /></tr></thead>
          <tbody>
            {(tariffs ?? []).map((t) => (
              <tr key={t.id} className={t.is_active ? '' : 'dim'}>
                <td><strong>{t.name}</strong></td>
                <td>{describe(t)}</td>
                <td>{when(t)}</td>
                <td className="num">{t.priority}</td>
                <td>{t.is_active ? <span className="tag tag-allow">Active</span> : <span className="tag">Off</span>}</td>
                <td className="num">{canEdit && <button className="link" onClick={() => setEditing(structuredClone(t))}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {editing && (
        <TariffEditor
          tariff={editing}
          onCancel={() => setEditing(null)}
          onSave={async (t) => {
            if (t.id) await call('PUT', `/tariffs/${t.id}`, t);
            else await call('POST', '/tariffs', t);
            setEditing(null);
            await load();
          }}
        />
      )}
    </>
  );
}

function num(v: string): number | undefined {
  return v.trim() === '' ? undefined : Number(v);
}

function TariffEditor({ tariff, onSave, onCancel }: { tariff: Tariff; onSave(t: Tariff): Promise<void>; onCancel(): void }) {
  const [t, setT] = useState<Tariff>(tariff);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = t.config;
  const setC = (patch: Partial<Tariff['config']>) => setT({ ...t, config: { ...t.config, ...patch } });
  const slabs = c.slabs ?? [{ minutes: 60, price: 40 }, { per_hour: 20 }];
  const opening = slabs.filter((s) => s.per_hour === undefined);
  const perHour = slabs.find((s) => s.per_hour !== undefined)?.per_hour;
  const setSlabs = (o: typeof opening, p: number | undefined) => setC({ slabs: [...o, { per_hour: p ?? 0 }] });
  const everyDay = t.days_of_week === null;

  function switchMode(mode: Tariff['mode']) {
    const keep = { free_minutes: c.free_minutes, multiplier: c.multiplier };
    setT({
      ...t, mode,
      config: mode === 'flat_window'
        ? { ...keep, price: 70, window_minutes: 720, repeat: true }
        : { ...keep, slabs: [{ minutes: 60, price: 40 }, { per_hour: 20 }], daily_cap: 200 },
    });
  }

  async function save() {
    setBusy(true);
    setError(null);
    const clean: Tariff['config'] = Object.fromEntries(Object.entries(t.config).filter(([, v]) => v !== undefined && !(typeof v === 'number' && Number.isNaN(v))));
    try {
      await onSave({ ...t, config: clean });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="drawer-backdrop" onClick={onCancel}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()} aria-label="Edit price">
        <h2>{t.id ? 'Edit price' : 'New price'}</h2>
        <label>Name<input value={t.name} placeholder="e.g. Weekend evenings" onChange={(e) => setT({ ...t, name: e.target.value })} /></label>

        <fieldset>
          <legend>How it charges</legend>
          <div className="segmented">
            <button className={t.mode === 'flat_window' ? 'on' : ''} onClick={() => switchMode('flat_window')}>Fixed price per block</button>
            <button className={t.mode === 'hourly' ? 'on' : ''} onClick={() => switchMode('hourly')}>Hourly rates</button>
          </div>
          {t.mode === 'flat_window' ? (
            <div className="row">
              <label>Price (₹)<input type="number" min={0} value={c.price ?? ''} onChange={(e) => setC({ price: num(e.target.value) })} /></label>
              <label>Per block of (hours)<input type="number" min={0.5} step={0.5} value={c.window_minutes ? c.window_minutes / 60 : ''} onChange={(e) => setC({ window_minutes: e.target.value ? Math.round(Number(e.target.value) * 60) : undefined })} /></label>
              <label className="check"><input type="checkbox" checked={c.repeat !== false} onChange={(e) => setC({ repeat: e.target.checked })} /> Charge again for each block</label>
            </div>
          ) : (
            <>
              {opening.map((s, i) => (
                <div className="row" key={i}>
                  <label>{i === 0 ? 'First' : 'Next'} (minutes)<input type="number" min={1} value={s.minutes ?? ''} onChange={(e) => { const o = [...opening]; o[i] = { ...s, minutes: num(e.target.value) }; setSlabs(o, perHour); }} /></label>
                  <label>Price (₹)<input type="number" min={0} value={s.price ?? ''} onChange={(e) => { const o = [...opening]; o[i] = { ...s, price: num(e.target.value) }; setSlabs(o, perHour); }} /></label>
                  <button className="link" onClick={() => setSlabs(opening.filter((_, j) => j !== i), perHour)} aria-label="Remove rate">Remove</button>
                </div>
              ))}
              <button className="link" onClick={() => setSlabs([...opening, { minutes: 60, price: 30 }], perHour)}>+ Add an opening rate</button>
              <div className="row">
                <label>Then per hour (₹)<input type="number" min={0} value={perHour ?? ''} onChange={(e) => setSlabs(opening, num(e.target.value))} /></label>
                <label>Max per day (₹, optional)<input type="number" min={0} value={c.daily_cap ?? ''} onChange={(e) => setC({ daily_cap: num(e.target.value) })} /></label>
              </div>
            </>
          )}
          <div className="row">
            <label>Free minutes<input type="number" min={0} value={c.free_minutes ?? ''} placeholder="0" onChange={(e) => setC({ free_minutes: num(e.target.value) })} /></label>
            <label>Multiplier (peak)<input type="number" min={0.1} step={0.1} value={c.multiplier ?? ''} placeholder="1" onChange={(e) => setC({ multiplier: num(e.target.value) })} /></label>
          </div>
        </fieldset>

        <fieldset>
          <legend>When it applies</legend>
          <label className="check"><input type="checkbox" checked={everyDay} onChange={(e) => setT({ ...t, days_of_week: e.target.checked ? null : [0, 6] })} /> Every day</label>
          {!everyDay && (
            <div className="days">
              {DAYS.map((d, i) => {
                const on = t.days_of_week?.includes(i) ?? false;
                return (
                  <button key={d} className={on ? 'on' : ''} onClick={() => {
                    const cur = t.days_of_week ?? [];
                    const next = on ? cur.filter((x) => x !== i) : [...cur, i].sort();
                    setT({ ...t, days_of_week: next });
                  }}>{d}</button>
                );
              })}
            </div>
          )}
          <div className="row">
            <label>From<input type="time" value={t.start_time?.slice(0, 5) ?? ''} onChange={(e) => setT({ ...t, start_time: e.target.value || null })} /></label>
            <label>Until<input type="time" value={t.end_time?.slice(0, 5) ?? ''} onChange={(e) => setT({ ...t, end_time: e.target.value || null })} /></label>
            <label>Zone type
              <select value={t.zone_type ?? ''} onChange={(e) => setT({ ...t, zone_type: e.target.value || null })}>
                <option value="">All zones</option>
                {ZONE_TYPES.map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
            </label>
          </div>
          <div className="row">
            <label>Priority<input type="number" value={t.priority} onChange={(e) => setT({ ...t, priority: Number(e.target.value) || 0 })} /></label>
            <label className="check"><input type="checkbox" checked={t.is_active} onChange={(e) => setT({ ...t, is_active: e.target.checked })} /> Active</label>
          </div>
          <p className="muted small">Leave times empty for all day. Higher priority wins when two prices match.</p>
        </fieldset>

        {error && <div className="alert">{error}</div>}
        <div className="drawer-actions">
          <button onClick={onCancel}>Cancel</button>
          <button className="primary" disabled={busy || !t.name.trim()} onClick={save}>{busy ? 'Saving…' : 'Save price'}</button>
        </div>
      </aside>
    </div>
  );
}
