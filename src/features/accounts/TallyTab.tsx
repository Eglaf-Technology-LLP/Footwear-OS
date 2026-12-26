import { Button } from '../../components/ui';
import { Card, downloadFile } from '../../components/kit';
import { inPeriod, type Period } from '../../data/period';
import { useData } from '../../data/store';
import { tallyFiles } from '../../data/tally';
import type { Voucher } from '../../domain/ledger';

export function TallyTab({ vouchers, period }: { vouchers: readonly Voucher[]; period: Period }) {
  const parties = useData((s) => s.parties);
  const files = tallyFiles(vouchers.filter((v) => inPeriod(v.at, period)), parties);
  const save = (name: string, content: string) => downloadFile(`tally-${name}-${period.from}-to-${period.to}.xml`, content, 'application/xml');
  return (
    <Card title="Tally file" className="max-w-xl">
      <p className="text-sm text-slate-700">{files.count} entries in this period.</p>
      <ol className="my-3 list-decimal space-y-1 pl-5 text-sm text-slate-700">
        <li>In Tally, take a backup of the company first.</li>
        <li>Import Data, Masters: choose the ledgers file.</li>
        <li>Import Data, Vouchers (Transactions): choose the entries file.</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button disabled={files.count === 0} onClick={() => save('ledgers', files.ledgers)}>1. Ledgers file</Button>
        <Button tone="primary" disabled={files.count === 0} onClick={() => save('entries', files.vouchers)}>2. Entries file</Button>
      </div>
      <p className="mt-3 text-xs text-slate-500">Stock goes to Tally as an amount, not size by size. Bank, UPI and card are one ledger. Bills cancelled later are left out, so cancel them in Tally too if they were sent before. Ask your CA to try it on a copy of the company first.</p>
    </Card>
  );
}
