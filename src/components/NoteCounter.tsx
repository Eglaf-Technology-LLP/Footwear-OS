import { Minus, Plus } from 'lucide-react';
import { NOTE_DENOMINATIONS, countCash, type NoteCounts } from '../domain/shift';
import { formatINR, rupees } from '../domain/money';

/** Note-by-note cash count: ₹500 × 12, ₹200 × 3 … plus coins. */
export function NoteCounter({
  counts,
  coins,
  onChange,
}: {
  counts: NoteCounts;
  coins: string;
  onChange: (counts: NoteCounts, coins: string) => void;
}) {
  const coinPaise = rupees(Number(coins) || 0);
  let total = 0;
  try {
    total = countCash(counts, Math.max(0, coinPaise));
  } catch {
    total = 0;
  }
  const set = (denomination: number, value: number) =>
    onChange({ ...counts, [denomination]: Math.max(0, Math.floor(value)) }, coins);

  return (
    <div className="space-y-2">
      {NOTE_DENOMINATIONS.map((d) => {
        const n = counts[d] ?? 0;
        return (
          <div key={d} className="flex items-center gap-3">
            <div className="num w-16 rounded-lg bg-emerald-50 px-2 py-1.5 text-center text-sm font-semibold text-emerald-800">
              ₹{d / 100}
            </div>
            <span className="text-slate-400">×</span>
            <div className="flex items-center rounded-xl ring-1 ring-slate-300">
              <button type="button" className="p-2 text-slate-500 hover:text-slate-900" onClick={() => set(d, n - 1)} aria-label={`One less ₹${d / 100} note`}>
                <Minus size={16} />
              </button>
              <input
                inputMode="numeric"
                className="num w-14 border-0 bg-transparent text-center text-base font-semibold outline-none"
                value={n === 0 ? '' : String(n)}
                placeholder="0"
                onChange={(e) => set(d, Number(e.target.value.replace(/\D/g, '')) || 0)}
                aria-label={`Number of ₹${d / 100} notes`}
              />
              <button type="button" className="p-2 text-slate-500 hover:text-slate-900" onClick={() => set(d, n + 1)} aria-label={`One more ₹${d / 100} note`}>
                <Plus size={16} />
              </button>
            </div>
            <div className="num ml-auto text-sm text-slate-600">{formatINR(d * n, true)}</div>
          </div>
        );
      })}
      <div className="flex items-center gap-3">
        <div className="w-16 rounded-lg bg-slate-100 px-2 py-1.5 text-center text-sm font-semibold text-slate-700">Coins</div>
        <span className="text-slate-400">₹</span>
        <input
          inputMode="decimal"
          className="num w-28 rounded-xl px-3 py-2 text-base font-semibold ring-1 ring-slate-300 outline-none focus:ring-indigo-500"
          value={coins}
          placeholder="0"
          onChange={(e) => onChange(counts, e.target.value.replace(/[^\d.]/g, ''))}
          aria-label="Coins total in rupees"
        />
      </div>
      <div className="flex items-center justify-between border-t border-slate-200 pt-3">
        <span className="text-sm font-medium text-slate-600">Counted</span>
        <span className="num text-xl font-bold">{formatINR(total)}</span>
      </div>
    </div>
  );
}
