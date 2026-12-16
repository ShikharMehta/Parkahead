'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSite } from '@/components/Shell';
import type { Zone } from '@/lib/api';

const ZONE_TYPES = ['standard', 'ev', 'accessible', 'covered', 'premium'];

export default function ZonesPage() {
  const { call, canEdit } = useSite();
  const [zones, setZones] = useState<Zone[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(() => {
    call<Zone[]>('GET', '/zones').then(setZones).catch((e) => setError(e.message));
  }, [call]);
  useEffect(load, [load]);

  async function update(z: Zone, patch: Partial<Zone>) {
    setSaving(z.id);
    setError(null);
    try {
      const saved = await call<Zone>('PATCH', `/zones/${z.id}`, patch);
      setZones((all) => all?.map((x) => (x.id === z.id ? { ...x, ...saved } : x)) ?? null);
    } catch (e) {
      setError(`${z.code}: ${(e as Error).message}`);
    } finally {
      setSaving(null);
    }
  }

  const levels = [...new Set((zones ?? []).map((z) => z.level))];
  const app = (zones ?? []).filter((z) => z.is_app_zone && z.is_active);
  const total = (zones ?? []).filter((z) => z.is_active).reduce((a, z) => a + z.total_slots, 0);
  const appSlots = app.reduce((a, z) => a + z.total_slots, 0);

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Zones</h1>
          <p className="muted">
            App zones are held for ParkAhead bookings; every other zone stays open for walk-ins.
            {zones && ` ${appSlots} of ${total} spaces (${total ? Math.round((appSlots / total) * 100) : 0}%) are app spaces.`}
          </p>
        </div>
      </header>
      {error && <div className="alert">{error}</div>}
      {levels.map((level) => (
        <section className="card" key={level}>
          <h2>Level {level}</h2>
          <div className="zone-grid">
            {zones!.filter((z) => z.level === level).map((z) => (
              <ZoneCard key={z.id} zone={z} canEdit={canEdit} busy={saving === z.id} onChange={(p) => update(z, p)} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function ZoneCard({ zone: z, canEdit, busy, onChange }: { zone: Zone; canEdit: boolean; busy: boolean; onChange(p: Partial<Zone>): void }) {
  const [slots, setSlots] = useState(String(z.total_slots));
  useEffect(() => setSlots(String(z.total_slots)), [z.total_slots]);
  const dirty = slots !== String(z.total_slots);

  return (
    <div className={`zone-card${z.is_app_zone ? ' app' : ''}${z.is_active ? '' : ' dim'}`}>
      <div className="zone-card-head">
        <strong>{z.code}</strong>
        {z.is_app_zone ? <span className="tag tag-allow">App zone</span> : <span className="tag">Walk-in</span>}
      </div>
      <div className="muted small">{z.is_app_zone ? `${z.held} booked now` : `${z.total_slots} spaces`}</div>
      <label className="small">Spaces
        <span className="inline">
          <input type="number" min={0} value={slots} disabled={!canEdit || busy} onChange={(e) => setSlots(e.target.value)} />
          {dirty && <button className="link" disabled={busy} onClick={() => onChange({ total_slots: Number(slots) })}>Save</button>}
        </span>
      </label>
      <label className="small">Type
        <select value={z.zone_type} disabled={!canEdit || busy} onChange={(e) => onChange({ zone_type: e.target.value })}>
          {ZONE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </label>
      {canEdit && (
        <button className={z.is_app_zone ? '' : 'primary'} disabled={busy || !z.is_active} onClick={() => onChange({ is_app_zone: !z.is_app_zone })}>
          {z.is_app_zone ? 'Return to walk-ins' : 'Make app zone'}
        </button>
      )}
    </div>
  );
}
