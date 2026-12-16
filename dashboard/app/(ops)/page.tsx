'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSite } from '@/components/Shell';
import { HourlyChart } from '@/components/HourlyChart';
import type { Overview } from '@/lib/api';
import { DECISION_LABEL, rupees, time, todayIn } from '@/lib/format';

export default function OverviewPage() {
  const { site, call, isAdmin } = useSite();
  const [day, setDay] = useState(() => todayIn(site.timezone));
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isToday = day === todayIn(site.timezone);

  const load = useCallback(() => {
    call<Overview>('GET', `/overview?day=${day}`)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, [call, day]);

  useEffect(() => {
    load();
    if (!isToday) return;
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [load, isToday]);

  const appCapacity = data?.zones.reduce((a, z) => a + z.capacity, 0) ?? 0;
  const appHeld = data?.zones.reduce((a, z) => a + z.held, 0) ?? 0;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>{isToday ? 'Today' : day}</h1>
          <p className="muted">App bookings at {site.name}{isToday ? ' · updates every 10 seconds' : ''}</p>
        </div>
        <input type="date" value={day} max={todayIn(site.timezone)} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Day" />
      </header>
      {error && <div className="alert">{error}</div>}
      {data && (
        <>
          <section className="kpis">
            <div className="kpi hero">
              <div className="kpi-label">{isAdmin ? 'Mall share' : 'Your share'}</div>
              <div className="kpi-value">{rupees(data.site_payout)}</div>
              <div className="kpi-note">of {rupees(data.collected)} collected from {data.bookings} booking{data.bookings === 1 ? '' : 's'}</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Parked now</div>
              <div className="kpi-value">{data.parked_now}</div>
              <div className="kpi-note">{data.reserved_now} more on the way</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">App zones in use</div>
              <div className="kpi-value">{appCapacity ? Math.round((appHeld / appCapacity) * 100) : 0}%</div>
              <div className="kpi-note">{appHeld} of {appCapacity} spaces</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">No-shows</div>
              <div className="kpi-value">{data.no_shows}</div>
              <div className="kpi-note">fees kept, spaces released</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Overstay billed</div>
              <div className="kpi-value">{rupees(data.overstay_billed)}</div>
              <div className="kpi-note">{rupees(data.overstay_site)} to the mall</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">ParkAhead share</div>
              <div className="kpi-value">{rupees(data.platform_revenue)}</div>
              <div className="kpi-note">booking fees and commission</div>
            </div>
          </section>

          <div className="grid-2">
            <section className="card">
              <h2>Bookings by arrival hour</h2>
              <HourlyChart values={data.hourly} />
            </section>
            <section className="card">
              <h2>App zones, live</h2>
              <ul className="zone-bars">
                {data.zones.map((z) => (
                  <li key={z.zone_id}>
                    <div className="zone-bar-head">
                      <strong>{z.zone_code}</strong>
                      <span className="muted">{z.free} free of {z.capacity}</span>
                    </div>
                    <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={z.capacity} aria-valuenow={z.held} aria-label={`${z.zone_code} in use`}>
                      <i style={{ width: `${z.capacity ? (z.held / z.capacity) * 100 : 0}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section className="card">
            <h2>Latest gate activity</h2>
            {data.events.length === 0 ? (
              <p className="muted">No cars through the gates yet.</p>
            ) : (
              <table>
                <thead><tr><th>Time</th><th>Gate</th><th>Plate</th><th>How</th><th>Result</th></tr></thead>
                <tbody>
                  {data.events.map((e) => (
                    <tr key={e.id}>
                      <td>{time(e.created_at, site.timezone)}</td>
                      <td>{e.gate_code} <span className="muted">{e.direction}</span></td>
                      <td className="mono">{e.plate ?? '—'}</td>
                      <td>{e.source === 'qr' ? 'QR code' : 'Number plate'}</td>
                      <td><span className={`tag tag-${e.decision}`}>{DECISION_LABEL[e.decision] ?? e.decision}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </>
  );
}
