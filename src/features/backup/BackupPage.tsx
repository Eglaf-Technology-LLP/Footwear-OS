import { useEffect, useState } from 'react';
import { DatabaseBackup } from 'lucide-react';
import { Button, Modal } from '../../components/ui';
import { Card, Page, attempt, downloadFile, toCsv, useMe, type ModuleProps } from '../../components/kit';
import {
  MAX_FILE_BYTES, backupReminder, billsLost, checkBackup, makeBackup, prepareRestore, readShopKeys, writeShopKeys, type BackupFile, type BackupSummary,
} from '../../data/backup';
import { useBackup } from '../../data/backupStore';
import { exportLists } from '../../data/exportLists';
import { LIVE } from '../../data/mode';
import { localDay } from '../../data/purchase';
import { dropSafetyCopy, readSafetyCopy, saveSafetyCopy } from '../../data/safetyCopy';
import { useData } from '../../data/store';
import { formatDateTime, nowIso } from '../../lib/util';
import { Field, inputClass } from '../stockin/Field';
import { LiveBackup } from './LiveBackup';

/** Chrome, Edge and Firefox give a site about five million characters. */
const SPACE = 5_000_000;

const PARTS: Record<string, string> = {
  'fos-data-v1': 'Shop: designs, stock, bills, parties, accounts',
  'fos-approvals-v1': 'Approval requests',
  'fos-counter-v1': 'Bill being made and held bills',
  'fos-purchase-draft-v1': 'Purchase being typed',
  'fos-count-v1': 'Stock count going on',
  'fos-accounts-v1': 'Bank statement lines',
  'fos-gst-v1': 'Addresses for e-invoice',
  'fos-team-v1': 'Attendance and salary',
  'fos-karigar-v1': 'Karigar jobs and material',
  'fos-orders-v1': 'Wedding orders',
  'fos-online-v1': 'Online orders',
  'fos-webcart-v1': 'Catalog cart',
  'fos-payables-v1': 'Vendor terms and debit notes',
  'fos-customers-v1': 'Consents and WhatsApp messages',
  'fos-backup-v1': 'Last backup date',
  'fos-counter-work-v1': 'Gift vouchers, deliveries, coupon codes',
};
const partName = (key: string) => PARTS[key] ?? key.replace(/^fos-|-v\d+$/g, '').replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase());
const size = (chars: number) => (chars >= 100_000 ? `${(chars / 1_000_000).toFixed(1)} MB` : `${Math.ceil(chars / 1000)} KB`);

export function BackupPage(props: ModuleProps) {
  return LIVE ? <LiveBackup {...props} /> : <BrowserBackup {...props} />;
}

function BrowserBackup({ notify }: ModuleProps) {
  const me = useMe();
  const data = useData();
  const { lastBackupAt, setLastBackup } = useBackup();
  const [chosen, setChosen] = useState<{ file: BackupFile; summary: BackupSummary; undo: boolean } | null>(null);
  const [safety, setSafety] = useState<BackupFile | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    readSafetyCopy().then((f) => setSafety(f ?? null), () => setSafety(null));
  }, []);

  const version = useData.persist.getOptions().version ?? 0;
  const parts = Object.entries(readShopKeys(localStorage)).map(([key, value]) => ({ key, chars: key.length + value.length })).sort((a, b) => b.chars - a.chars);
  const used = parts.reduce((a, p) => a + p.chars, 0);
  const photos = data.designs.reduce((a, d) => a + (d.photos ?? []).join('').length, 0);
  const reminder = backupReminder(lastBackupAt);

  const download = () =>
    attempt(notify, () => {
      if (me.role !== 'owner') throw new Error('Only the owner can take a backup');
      const at = nowIso();
      data.log('module', 'Backup file saved', me.id);
      setLastBackup(at);
      downloadFile(`footwear-os-backup-${localDay()}-${at.slice(11, 16).replace(':', '')}.json`, JSON.stringify(makeBackup(localStorage, at)), 'application/json');
      return 'Backup saved to the Downloads folder';
    });

  const check = (text: string, undo: boolean) => {
    const result = checkBackup(text, version);
    setError(result.ok ? '' : result.error);
    if (result.ok) setChosen({ file: result.file, summary: result.summary, undo });
  };

  return (
    <Page icon={DatabaseBackup} title="Backup" hint="Everything is kept only in this browser. If the computer breaks or the browser is cleaned, only a backup file brings it back.">
      {reminder ? <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900">{reminder}</p> : null}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Save a backup">
          <p className="mb-3 text-sm text-slate-600">{lastBackupAt ? `Last backup: ${formatDateTime(lastBackupAt)}.` : 'No backup yet.'} Keep the file on a pen drive or in your own Drive, not only on this computer.</p>
          <Button tone="primary" onClick={download}>Save backup file</Button>
          <p className="mt-3 rounded-lg bg-rose-50 p-2.5 text-xs text-rose-900">The file holds customers' names and mobile numbers, your costs and every PIN, and it is not locked. Do not send it to staff or in a WhatsApp group.</p>
        </Card>

        <Card title="Restore a backup">
          <Field label="Backup file" hint="You see what is inside before anything changes.">
            <input
              type="file"
              accept=".json,application/json"
              className={inputClass}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                if (file.size > MAX_FILE_BYTES) setError('This file is too big to be a backup. Nothing was changed.');
                else void file.text().then((t) => check(t, false), () => setError('This file could not be opened. Nothing was changed.'));
              }}
            />
          </Field>
          {error ? <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-2.5 text-sm text-rose-900">{error}</p> : null}
          {safety ? (
            <div className="mt-4 border-t border-slate-100 pt-3 text-sm">
              <p>Before the last restore, a safety copy was made on {formatDateTime(safety.createdAt)}.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button onClick={() => check(JSON.stringify(safety), true)}>Undo the restore</Button>
                <Button tone="ghost" onClick={() => window.confirm('Delete the safety copy? The restore can then not be undone.') && void dropSafetyCopy().then(() => setSafety(null))}>Delete the safety copy</Button>
              </div>
            </div>
          ) : null}
        </Card>

        <Card title="Lists for Excel">
          <p className="mb-2 text-xs text-slate-500">To read or give to the CA. These cannot be restored. PINs are not in them; customer numbers and costs are.</p>
          <div className="flex flex-wrap gap-2">
            {exportLists(data).map((l) => (
              <Button key={l.id} onClick={() => downloadFile(`${l.id}-${localDay()}.csv`, toCsv(l.rows()))}>{l.label}</Button>
            ))}
          </div>
        </Card>

        <Card title="Space used in this browser">
          <div className="mb-1 h-2 overflow-hidden rounded-full bg-brand-100"><div className={`h-full rounded-full ${used > SPACE * 0.8 ? 'bg-rose-600' : 'bg-brand-600'}`} style={{ width: `${Math.min(100, (used / SPACE) * 100)}%` }} /></div>
          <p className="text-sm">{size(used)} of about {size(SPACE)}, photos {size(photos)}</p>
          {used > SPACE * 0.8 ? <p className="mt-1 text-sm font-medium text-rose-700">Almost full. Save a backup and remove some photos, or new bills cannot be saved.</p> : null}
          <ul className="mt-2 divide-y divide-slate-100 text-xs text-slate-600">
            {parts.map((p) => <li key={p.key} className="flex justify-between gap-3 py-1"><span>{partName(p.key)}</span><span className="num whitespace-nowrap">{size(p.chars)}</span></li>)}
          </ul>
        </Card>
      </div>
      {chosen ? <RestoreDialog {...chosen} ownerId={me.role === 'owner' ? me.id : ''} onClose={() => setChosen(null)} /> : null}
    </Page>
  );
}

const WORD = 'RESTORE';

function RestoreDialog({ file, summary: s, undo, ownerId, onClose }: { file: BackupFile; summary: BackupSummary; undo: boolean; ownerId: string; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lost = billsLost(readShopKeys(localStorage), file);
  const rows: [string, string][] = [
    ['Shop', s.live ? s.business : `${s.business} (demo)`],
    ['Saved on', formatDateTime(s.createdAt)],
    ['Bills', s.lastBill ? `${s.bills}, last ${s.lastBill.no} on ${formatDateTime(s.lastBill.at)}` : '0'],
    ['Returns', String(s.returns)],
    ['Designs', String(s.designs)],
    ['Lots', String(s.purchases)],
    ['Customers and parties', String(s.parties)],
    ['Money entries', String(s.entries)],
    ['Staff', String(s.staff)],
    ['Other parts', s.keys.filter((k) => k !== 'fos-data-v1').map(partName).join(', ') || 'None'],
  ];

  const restore = async () => {
    setBusy(true);
    try {
      if (!ownerId) throw new Error('Only the owner can restore a backup');
      const copy = makeBackup(localStorage);
      try {
        await saveSafetyCopy(copy);
      } catch {
        throw new Error('The safety copy could not be saved, so nothing was changed. Private windows do not allow it.');
      }
      // Read again: another tab may have saved a bill while the copy was being written.
      const now = readShopKeys(localStorage);
      if (JSON.stringify(now) !== JSON.stringify(copy.data)) throw new Error('Something was saved in another tab just now. Close the other tabs and try again.');
      writeShopKeys(localStorage, prepareRestore(file, now, ownerId, `${undo ? 'Restore undone, back to' : 'Backup restored, made on'} ${formatDateTime(file.createdAt)}`));
      // The page still holds the old data and would write it back.
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Not restored');
      setBusy(false);
    }
  };

  return (
    <Modal title={undo ? 'Undo the restore' : 'Restore this backup?'} onClose={onClose}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      <div className="mt-4 space-y-2 text-sm">
        <p className="font-medium text-rose-800">Everything on this device is replaced by what is in the file.</p>
        {lost > 0 ? <p className="rounded-lg bg-rose-50 p-2.5 text-rose-900">{lost} {lost === 1 ? 'bill' : 'bills'} on this device {lost === 1 ? 'is' : 'are'} not in the file and will go. Their numbers will not be used again.</p> : null}
        <p className="text-slate-600">A safety copy of today's data is made first, so this can be undone. Then everyone enters their PIN again, as it was in the file. Close other tabs of this app first.</p>
      </div>
      <form
        className="mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void restore();
        }}
      >
        <Field label={`Type ${WORD} to go on`}>
          <input className={inputClass} value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
        </Field>
        {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
        <Button type="submit" tone="danger" disabled={busy || typed.trim().toUpperCase() !== WORD}>Replace everything</Button>
      </form>
    </Modal>
  );
}
