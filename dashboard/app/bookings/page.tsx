'use client';

import { useEffect, useState } from 'react';
import { useSite } from '@/components/Shell';
import type { BookingRow } from '@/lib/api';
import { STATUS_LABEL, dayTime, duration, rupees } from '@/lib/format';

export default function BookingsPage() {
  const { site, call } = useSite();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [day, setDay] = useState('');
  const [rows, setRows] = useState<BookingRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (q.trim()) params.set('q', q.trim());
    if (day) params.set('day', day);
    const t = setTimeout(() => {
      call<BookingRow[]>('GET', `/bookings?${params}`)
        .then((r) => {
          setRows(r);
          setError(null);
        })
        .catch((e) => setError(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [call, status, q, day]);

  const total = rows?.reduce((a, r) => a + Number(r.site_payout), 0) ?? 0;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Bookings</h1>
          <p className="muted">Newest first, up to 100. Times in {site.timezone.replace('_', ' ')}.</p>
        </div>
      </header>
      <div className="filters">
        <input placeholder="Search vehicle number" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search vehicle number" />
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Booked on" />
        {(q || status || day) && <button className="link" onClick={() => { setQ(''); setStatus(''); setDay(''); }}>Clear</button>}
      </div>
      {error && <div className="alert">{error}</div>}
      <section className="card flush">
        {rows === null ? (
          <p className="muted pad">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="muted pad">No bookings match.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Vehicle</th><th>Status</th><th>Zone</th><th>Booked for</th><th>In</th><th>Out</th>
                <th className="num">Paid</th><th className="num">Mall share</th><th className="num">Overstay</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.vehicle_plate}</td>
                  <td><span className={`tag status-${r.status}`}>{STATUS_LABEL[r.status] ?? r.status}</span></td>
                  <td>{r.zone}</td>
                  <td>{dayTime(r.start_at, site.timezone)} <span className="muted">· {duration(r.duration_minutes)}</span></td>
                  <td>{dayTime(r.entered_at, site.timezone)}</td>
                  <td>{dayTime(r.exited_at, site.timezone)}</td>
                  <td className="num">{rupees(r.total_payable)}</td>
                  <td className="num">{rupees(r.site_payout)}</td>
                  <td className="num">{Number(r.overstay_fee) > 0 ? rupees(r.overstay_fee) : ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td colSpan={7} className="muted">{rows.length} booking{rows.length === 1 ? '' : 's'}</td><td className="num"><strong>{rupees(total)}</strong></td><td /></tr>
            </tfoot>
          </table>
        )}
      </section>
    </>
  );
}
