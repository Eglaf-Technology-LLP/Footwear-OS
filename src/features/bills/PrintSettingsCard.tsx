import { useState } from 'react';
import { Card, useChange, useMe, type Notify } from '../../components/kit';
import { Button } from '../../components/ui';
import { NO_PRINT } from '../../data/invoice';
import { LIVE } from '../../data/mode';
import { shrinkPhoto } from '../../lib/photo';
import { savePrintSettings, usePrint } from '../../live/actions/selling';
import { OLD_DATABASE, useLive } from '../../live/engine';
import { useData } from '../../data/store';
import { Field, inputClass } from '../stockin/Field';

/** What stands on an A4 or A5 invoice beside the figures. One set for each GST registration. */
export function PrintSettingsCard({ notify }: { notify: Notify }) {
  const place = useData((s) => s.settings.locationId);
  const state = useLive((s) => s.modules.selling);
  const print = usePrint(place);
  if (LIVE && state !== 'ready') return <Card title="Invoice on A4 or A5"><p className="text-sm text-slate-600">{state === 'old' ? OLD_DATABASE : 'Loading…'}</p></Card>;
  const { logo: _, ...saved } = print;
  // Typed text must not be lost when the logo arrives, but another store has its own settings.
  return <Form key={`${place}|${JSON.stringify(saved)}`} print={print} notify={notify} />;
}

function Form({ print, notify }: { print: ReturnType<typeof usePrint>; notify: Notify }) {
  const me = useMe();
  const [f, setF] = useState(() => ({ ...NO_PRINT, ...print }));
  /** undefined: as it is. null: take it away. */
  const [logo, setLogo] = useState<string | null | undefined>(undefined);
  const { busy, run } = useChange(notify);
  const shown = logo === undefined ? print.logo : (logo ?? undefined);
  const text = (key: 'terms' | 'footer' | 'bankName' | 'accountName' | 'accountNo' | 'ifsc') => ({ className: inputClass, value: f[key], onChange: (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value }) });
  return (
    <Card title="Invoice on A4 or A5">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Logo" hint="A small JPG or PNG">
          <input
            type="file" accept="image/*" className="block w-full text-sm"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void run(async () => { setLogo(await shrinkPhoto(file, 320)); return 'Logo ready. Now save.'; });
            }}
          />
        </Field>
        <div className="flex items-center gap-2">{shown ? <><img src={shown} alt="Logo of the shop" className="max-h-14 max-w-32 rounded ring-1 ring-slate-200" /><Button tone="ghost" onClick={() => setLogo(null)}>Remove logo</Button></> : <span className="text-sm text-slate-500">No logo</span>}</div>
        <Field label="Usual paper">
          <select className={inputClass} value={f.paper} onChange={(e) => setF({ ...f, paper: e.target.value as 'A4' | 'A5' })}><option value="A4">A4</option><option value="A5">A5 (half page)</option></select>
        </Field>
        <Field label="Bank"><input {...text('bankName')} /></Field>
        <Field label="Account holder"><input {...text('accountName')} /></Field>
        <Field label="Account number"><input {...text('accountNo')} inputMode="numeric" /></Field>
        <Field label="IFSC"><input {...text('ifsc')} /></Field>
        <Field label="Last line of the paper" className="sm:col-span-2"><input {...text('footer')} placeholder="Thank you, visit again" /></Field>
        <Field label="Terms" hint="One on each line" className="sm:col-span-3"><textarea rows={3} {...text('terms')} placeholder={'Exchange within 7 days with this bill\nInterest of 18% a year after the due day'} /></Field>
      </div>
      <div className="mt-3 flex justify-end">
        <Button tone="primary" disabled={busy} onClick={() => void run(async () => { await savePrintSettings(f, logo, me.id); setLogo(undefined); return 'Saved. The next invoice looks like this.'; })}>Save invoice settings</Button>
      </div>
    </Card>
  );
}
