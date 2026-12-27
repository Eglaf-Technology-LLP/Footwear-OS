import { useState } from 'react';
import { DatabaseBackup } from 'lucide-react';
import { Button } from '../../components/ui';
import { Card, Page, downloadFile, toCsv, useChange, type ModuleProps } from '../../components/kit';
import { PeriodPicker } from '../../components/PeriodPicker';
import { useBackup } from '../../data/backupStore';
import { exportLists } from '../../data/exportLists';
import { periodError, quickPeriod } from '../../data/period';
import { localDay } from '../../data/purchase';
import { useData } from '../../data/store';
import { formatDateTime, nowIso } from '../../lib/util';
import { loadLists, shopCopy } from '../../live/actions/money';

/** Lists of papers with a date: a device has only the recent ones, so they are asked for a period. */
const DATED = ['bills', 'bill-items', 'returns', 'accounts'];

const COUNTS: [string, string][] = [
  ['bills', 'Bills'], ['returns', 'Returns'], ['designs', 'Designs'], ['lots', 'Lots'], ['parties', 'Customers and parties'], ['entries', 'Money entries'],
];

/** The live shop is kept on the server. This page only gives the owner a copy; it cannot be put back from here. */
export function LiveBackup({ notify }: ModuleProps) {
  const data = useData();
  const { lastBackupAt, setLastBackup, counts } = useBackup();
  const [period, setPeriod] = useState(() => quickPeriod('month'));
  const { busy, run } = useChange(notify);
  const lists = exportLists(data);

  const download = () =>
    void run(async () => {
      const text = await shopCopy();
      const at = nowIso();
      downloadFile(`footwear-os-shop-${localDay()}-${at.slice(11, 16).replace(':', '')}.json`, text, 'application/json');
      setLastBackup(at);
      return 'The copy is in the Downloads folder';
    });
  const dated = (id: string) =>
    void run(async () => {
      const list = exportLists(await loadLists(period)).find((l) => l.id === id)!;
      downloadFile(`${id}-${period.from}-to-${period.to}.csv`, toCsv(list.rows()));
      return `${list.label} saved to the Downloads folder`;
    });

  return (
    <Page icon={DatabaseBackup} title="Backup" hint="The shop is kept on the server, not in this browser. If this computer breaks, log in on another one.">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Download everything">
          <p className="mb-3 text-sm text-slate-600">
            One file with all that the server has of this shop, to keep yourself. {lastBackupAt ? `Last download on this browser: ${formatDateTime(lastBackupAt)}.` : 'Not downloaded on this browser yet.'}
          </p>
          <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            {COUNTS.map(([id, label]) => <div key={id} className="contents"><dt className="text-slate-500">{label}</dt><dd className="num">{counts?.[id] ?? 0}</dd></div>)}
          </dl>
          <Button tone="primary" disabled={busy} onClick={download}>{busy ? 'Please wait…' : 'Download all data'}</Button>
          <p className="mt-3 text-sm text-slate-600">This file is for safe keeping. The app cannot put it back into the shop.</p>
          <p className="mt-3 rounded-lg bg-rose-50 p-2.5 text-xs text-rose-900">The file holds customers' names and mobile numbers, salaries and your costs, and it is not locked. Do not send it to staff or in a WhatsApp group. PINs and passwords are not in it.</p>
        </Card>

        <Card title="Lists for Excel">
          <p className="mb-2 text-xs text-slate-500">To read or give to the CA. Customer numbers and costs are in them.</p>
          <h3 className="mb-2 text-sm font-semibold">Of a period</h3>
          <PeriodPicker value={period} onChange={setPeriod} />
          <div className="mt-2 flex flex-wrap gap-2">
            {lists.filter((l) => DATED.includes(l.id)).map((l) => <Button key={l.id} disabled={busy || periodError(period) !== null} onClick={() => dated(l.id)}>{l.label}</Button>)}
          </div>
          <h3 className="mt-4 mb-2 text-sm font-semibold">As it is now</h3>
          <div className="flex flex-wrap gap-2">
            {lists.filter((l) => !DATED.includes(l.id)).map((l) => <Button key={l.id} onClick={() => downloadFile(`${l.id}-${localDay()}.csv`, toCsv(l.rows()))}>{l.label}</Button>)}
          </div>
        </Card>
      </div>
    </Page>
  );
}
