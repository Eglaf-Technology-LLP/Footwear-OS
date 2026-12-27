import { useState } from 'react';
import { Button } from '../../components/ui';
import { Card, waLink, type Notify } from '../../components/kit';
import { localDay } from '../../data/purchase';
import { dailySummary } from '../../data/reports';
import { useData } from '../../data/store';
import { isValidMobile } from '../../lib/util';
import { Loaded, usePapers } from '../../live/period';
import { Field, inputClass } from '../stockin/Field';

export function ClosingCard({ notify }: { notify: Notify }) {
  const data = useData();
  const [day, setDay] = useState(() => localDay());
  const [mobile, setMobile] = useState(() => data.staff.find((s) => s.role === 'owner' && !s.inactive && s.mobile)?.mobile ?? '');
  const shown = day || localDay();
  const view = usePapers({ from: shown, to: shown });
  return (
    <Card title="Closing message to the owner" className="max-w-xl">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Day"><input type="date" className={inputClass} value={day} max={localDay()} onChange={(e) => setDay(e.target.value)} /></Field>
        <Field label="Owner's WhatsApp number" hint="Taken from Settings, Staff"><input inputMode="numeric" className={inputClass} value={mobile} onChange={(e) => setMobile(e.target.value.trim())} /></Field>
      </div>
      <Loaded view={view}>{(papers) => <Message text={dailySummary(papers, shown)} mobile={mobile} notify={notify} />}</Loaded>
      <p className="mt-2 text-xs text-slate-500">WhatsApp opens with the message; you press send. It cannot go out on its own.</p>
    </Card>
  );
}

function Message({ text, mobile, notify }: { text: string; mobile: string; notify: Notify }) {
  return (
    <>
      <pre className="my-3 rounded-xl bg-emerald-50 p-3 font-sans text-sm whitespace-pre-wrap">{text}</pre>
      <div className="flex flex-wrap gap-2">
        <Button
          tone="success"
          onClick={() => {
            if (!isValidMobile(mobile)) notify('Enter the 10-digit mobile number of the owner', 'error');
            else window.open(waLink(mobile, text), '_blank', 'noopener');
          }}
        >
          Open in WhatsApp
        </Button>
        <Button onClick={() => void navigator.clipboard?.writeText(text).then(() => notify('Copied'), () => notify('Could not copy', 'error'))}>Copy</Button>
      </div>
    </>
  );
}
