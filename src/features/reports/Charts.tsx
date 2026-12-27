import { useEffect, useRef, useState } from 'react';
import { formatINR } from '../../domain/money';

export interface Bar {
  key: string;
  label: string;
  value: number;
  /** Second line of the tooltip. */
  note: string;
}

const FILL = 'var(--color-brand-600)';
const HOVER = 'var(--color-brand-400)';

const compact = (paise: number) => {
  const r = Math.abs(paise) / 100;
  const s = r >= 1e7 ? `${+(r / 1e7).toFixed(1)} Cr` : r >= 1e5 ? `${+(r / 1e5).toFixed(1)} L` : r >= 1000 ? `${+(r / 1000).toFixed(1)}K` : String(Math.round(r));
  return `${paise < 0 ? '-' : ''}₹${s}`;
};

function step(range: number): number {
  const raw = Math.max(100, range / 3);
  const unit = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((n) => n * unit).find((n) => n >= raw) ?? raw;
}

/** Width of the box, so that text on the chart is never scaled down on a phone. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const watch = new ResizeObserver(([e]) => e && setWidth(Math.max(220, e.contentRect.width)));
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A column for each day or hour. Below zero when more came back than was sold. */
export function Columns({ bars, title }: { bars: readonly Bar[]; title: string }) {
  const [ref, width] = useWidth();
  const [on, setOn] = useState<number | null>(null);
  const height = 190;
  const [left, bottom, top] = [48, 22, 10];
  const max = Math.max(0, ...bars.map((b) => b.value));
  const min = Math.min(0, ...bars.map((b) => b.value));
  const s = step(max - min || 100);
  const hi = Math.max(s, Math.ceil(max / s) * s);
  const lo = Math.floor(min / s) * s;
  const y = (v: number) => top + ((hi - v) / (hi - lo)) * (height - top - bottom);
  const band = (width - left) / Math.max(1, bars.length);
  const w = Math.max(1, Math.min(24, band - 2));
  const ticks = Array.from({ length: Math.round((hi - lo) / s) + 1 }, (_, i) => lo + i * s);
  const every = Math.ceil(bars.length / Math.max(1, Math.floor((width - left) / 62)));
  const hovered = on === null ? undefined : bars[on];
  return (
    <div ref={ref} className="relative" onPointerLeave={() => setOn(null)}>
      <svg width={width} height={height} role="img" aria-label={title} className="block max-w-full">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={width} y1={y(t)} y2={y(t)} stroke={t === 0 ? '#94a3b8' : '#e2e8f0'} />
            <text x={left - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#64748b">{compact(t)}</text>
          </g>
        ))}
        {bars.map((b, i) => {
          const x = left + i * band + (band - w) / 2;
          const h = Math.abs(y(b.value) - y(0));
          const r = Math.min(4, w / 2, h);
          const up = b.value >= 0;
          const end = y(b.value);
          const bend = up ? r : -r;
          return (
            <g key={b.key}>
              {h > 0 ? <path d={`M${x},${y(0)} V${end + bend} Q${x},${end} ${x + r},${end} H${x + w - r} Q${x + w},${end} ${x + w},${end + bend} V${y(0)} Z`} fill={on === i ? HOVER : FILL} /> : null}
              {i % every === 0 ? <text x={left + i * band + band / 2} y={height - 6} textAnchor="middle" fontSize="11" fill="#64748b">{b.label}</text> : null}
              <rect x={left + i * band} y={0} width={band} height={height} fill="transparent" onPointerEnter={() => setOn(i)} onPointerDown={() => setOn(i)} />
            </g>
          );
        })}
      </svg>
      {hovered && on !== null ? (
        <div className="pointer-events-none absolute top-0 z-10 rounded-lg bg-white px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg ring-1 ring-slate-200" style={left + on * band > width / 2 ? { right: width - (left + on * band) + 6 } : { left: left + (on + 1) * band + 6 }}>
          <b className="num block text-sm">{formatINR(hovered.value)}</b>
          {hovered.label}, {hovered.note}
        </div>
      ) : null}
    </div>
  );
}

/** Long names read best beside lying bars. The table below has every value. */
export function LyingBars({ bars, title }: { bars: readonly Bar[]; title: string }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <ul aria-label={title} className="space-y-1.5">
      {bars.map((b) => (
        <li key={b.key} title={`${b.label}: ${formatINR(b.value)}, ${b.note}`} className="group grid grid-cols-[minmax(6rem,14rem)_1fr] items-center gap-2 text-xs">
          <span className="truncate text-slate-700">{b.label}</span>
          <span className="flex items-center gap-2">
            <svg height="16" className="min-w-0" style={{ width: `calc((100% - 5rem) * ${Math.max(0, b.value) / max})` }} aria-hidden>
              <rect width="100%" height="16" rx="4" fill={FILL} className="group-hover:opacity-80" />
              <rect width="4" height="16" fill={FILL} className="group-hover:opacity-80" />
            </svg>
            <span className="num whitespace-nowrap text-slate-800">{compact(b.value)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
