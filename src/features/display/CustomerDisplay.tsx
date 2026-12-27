import { useEffect, useState } from 'react';
import { Footprints } from 'lucide-react';
import { ShoeArt } from '../../components/ShoeArt';
import { onDisplay, readDisplay, THANKS_FOR } from '../../data/display';
import { formatINR } from '../../domain/money';

/** The second screen, facing the customer. It only shows; the counter window beside it does the work. */
export function CustomerDisplay() {
  const [s, setS] = useState(readDisplay);
  useEffect(() => {
    const look = () => setS(readDisplay());
    const t = window.setInterval(look, 5_000); // ends the thanks, and an old bill
    const stop = onDisplay(look);
    return () => {
      window.clearInterval(t);
      stop();
    };
  }, []);
  const thanks = s?.thanks && Date.now() - s.thanks.at < THANKS_FOR ? s.thanks : null;
  if (!s || s.lines.length === 0) {
    return (
      <main className="flex h-full flex-col items-center justify-center gap-5 bg-brand-900 p-8 text-center text-white">
        <span className="rounded-3xl bg-accent p-5 text-brand-950"><Footprints size={56} /></span>
        {thanks ? (
          <>
            <h1 className="text-6xl font-bold">Thank you!</h1>
            <p className="num text-3xl">Your bill: {formatINR(thanks.total)}</p>
            {thanks.saving > 0 ? <p className="num text-2xl text-accent">You saved {formatINR(thanks.saving, true)}</p> : null}
          </>
        ) : (
          <>
            <h1 className="text-6xl font-bold">Welcome</h1>
            <p className="text-3xl">{s?.shop}</p>
          </>
        )}
      </main>
    );
  }
  return (
    <main className="flex h-full flex-col bg-slate-50">
      <header className="bg-brand-900 px-6 py-3 text-xl font-semibold text-white">{s.shop}</header>
      <div className="flex min-h-0 flex-1 max-md:flex-col">
        <ul className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
          {[...s.lines].reverse().map((l) => (
            <li key={l.key} className="flex items-center gap-4 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
              <ShoeArt style={l.look.style} color={l.look.colourHex} accent={l.look.accentHex} className="h-16 w-28 shrink-0" />
              <span className="min-w-0 flex-1"><b className="block text-2xl">{l.name}</b><span className="text-lg text-slate-600">{l.detail}</span></span>
              <span className="num text-right">
                {l.list > l.price ? <span className="block text-lg text-slate-500 line-through">{formatINR(l.list * l.qty, true)}</span> : null}
                <b className="block text-3xl">{formatINR(l.price * l.qty, true)}</b>
                {l.qty > 1 ? <span className="text-base text-slate-500">{l.qty} × {formatINR(l.price, true)}</span> : null}
              </span>
            </li>
          ))}
        </ul>
        <aside className="flex shrink-0 flex-col justify-center gap-4 bg-white p-6 text-center md:w-96 md:border-l md:border-slate-200">
          <div><div className="text-xl text-slate-600">To pay</div><div className="num text-6xl font-bold">{formatINR(s.total)}</div></div>
          {s.saving > 0 ? <div className="num rounded-2xl bg-emerald-50 p-3 text-2xl font-bold text-emerald-800 ring-1 ring-emerald-200">You save {formatINR(s.saving, true)}</div> : null}
          {s.upi ? <div><img src={s.upi.qr} alt="UPI QR code" className="mx-auto h-64 w-64" /><p className="num text-xl font-semibold">Scan to pay {formatINR(s.upi.amount)}</p></div> : null}
        </aside>
      </div>
    </main>
  );
}
