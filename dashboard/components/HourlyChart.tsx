'use client';

import { useState } from 'react';

const W = 640;
const H = 200;
const PAD = { top: 12, right: 8, bottom: 26, left: 32 };

const hourLabel = (h: number) => (h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? '12 pm' : `${h - 12} pm`);

/** Bookings by arrival hour: one series, one hue, hover for the exact count. */
export function HourlyChart({ values }: { values: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(4, ...values);
  const step = max <= 8 ? 2 : max <= 20 ? 5 : Math.ceil(max / 4 / 10) * 10;
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / 24;
  const barW = Math.max(slot - 4, 2);
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;

  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Bookings by arrival hour" className="chart">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="grid" />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" className="axis">{t}</text>
          </g>
        ))}
        {values.map((v, h) => {
          const x = PAD.left + h * slot + (slot - barW) / 2;
          const bh = (v / top) * plotH;
          const r = Math.min(4, bh / 2, barW / 2);
          const by = PAD.top + plotH - bh;
          return (
            <g key={h} onMouseEnter={() => setHover(h)} onMouseLeave={() => setHover(null)}>
              <rect x={PAD.left + h * slot} y={PAD.top} width={slot} height={plotH} fill="transparent" />
              {v > 0 && (
                <path
                  className={hover === h ? 'bar bar-hover' : 'bar'}
                  d={`M${x},${by + bh} V${by + r} Q${x},${by} ${x + r},${by} H${x + barW - r} Q${x + barW},${by} ${x + barW},${by + r} V${by + bh} Z`}
                />
              )}
              {h % 3 === 0 && (
                <text x={PAD.left + h * slot + slot / 2} y={H - 8} textAnchor="middle" className="axis">{hourLabel(h)}</text>
              )}
            </g>
          );
        })}
        <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} className="baseline" />
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ left: `${((PAD.left + hover * slot + slot / 2) / W) * 100}%` }}>
          <strong>{values[hover]}</strong> booking{values[hover] === 1 ? '' : 's'}
          <div className="muted">{hourLabel(hover)} to {hourLabel((hover + 1) % 24)}</div>
        </div>
      )}
    </div>
  );
}
