import type { ShoeStyle } from '../data/types';
import { shade } from '../lib/util';

/**
 * Stand-in illustration for the photo grid. In the real app each design shows the photos taken
 * with the phone camera at purchase entry; this keeps the demo light and still lets staff pick
 * by what they see.
 */
export function ShoeArt({
  style,
  color,
  accent,
  className = '',
}: {
  style: ShoeStyle;
  color: string;
  accent: string;
  className?: string;
}) {
  const sole = shade(color, 0.5);
  return (
    <svg viewBox="0 0 120 64" className={className} aria-hidden="true">
      {style === 'accessory' ? (
        <g>
          <rect x="14" y="30" width="44" height="20" rx="6" fill={color} />
          <ellipse cx="36" cy="30" rx="22" ry="6" fill={accent} stroke={sole} strokeWidth="1.5" />
          <rect x="64" y="30" width="44" height="11" rx="5.5" fill="#a16207" />
          <rect x="68" y="41" width="36" height="8" rx="2" fill="#44403c" />
        </g>
      ) : style === 'kolhapuri' || style === 'sandal' ? (
        <g>
          <path d="M8 47c0-4 4-6 10-6h82c10 0 16 2 16 6s-6 6-16 6H18c-6 0-10-2-10-6z" fill={sole} />
          <path d="M11 44.5h103" stroke={color} strokeWidth="3" strokeLinecap="round" />
          <path d="M28 42c4-17 26-19 32 0" stroke={color} strokeWidth="7" fill="none" strokeLinecap="round" />
          <path d="M67 42c4-11 20-13 26 0" stroke={color} strokeWidth="5" fill="none" strokeLinecap="round" />
          {style === 'kolhapuri' ? (
            <g>
              <circle cx="101" cy="37" r="4" stroke={accent} strokeWidth="2.5" fill="none" />
              {[34, 40, 46, 52].map((x) => (
                <circle key={x} cx={x} cy={x < 44 ? 30 : 31} r="1.3" fill={accent} />
              ))}
            </g>
          ) : null}
        </g>
      ) : (
        <g transform={style === 'kids' ? 'translate(10 8) scale(0.85)' : undefined}>
          <path
            d="M10 46c0-12 8-18 20-17 10 1 16-2 26-5 14-4 30 0 42 6 8 4 14 3 18-4 3 8-2 18-14 20z"
            fill={color}
          />
          <path d="M8 46h96c6 0 11-3 14-9 0 8-6 15-16 15H14c-4 0-6-2-6-4z" fill={sole} />
          <path d="M14 33c6-5 16-6 24-3" stroke={accent} strokeWidth="2.5" fill="none" strokeLinecap="round" />
          {style === 'juti'
            ? [58, 70, 82, 94].map((x, i) => (
                <circle key={x} cx={x} cy={i % 2 ? 36 : 31} r="2.4" fill="#f8fafc" stroke={accent} strokeWidth="1" />
              ))
            : [56, 64, 72, 80, 88, 62, 74, 86].map((x, i) => (
                <circle key={`${x}-${i}`} cx={x} cy={i < 5 ? 30 + (i % 2) : 37} r="1.5" fill={accent} />
              ))}
        </g>
      )}
    </svg>
  );
}
