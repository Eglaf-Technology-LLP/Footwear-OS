import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { Page, Tabs, type ModuleProps, type Notify } from '../../components/kit';
import { PeriodPicker } from '../../components/PeriodPicker';
import { periodError, quickPeriod, type Period } from '../../data/period';
import type { Voucher } from '../../domain/ledger';
import { Loaded, useBooks } from '../../live/period';
import { BankTab } from './BankTab';
import { DayBook, LedgerTab } from './BooksTabs';
import { CloseTab } from './CloseTab';
import { EntryTab } from './EntryTab';
import { ExpenseTab } from './ExpenseTab';
import { BalanceTab, ProfitTab, TrialTab } from './StatementTabs';
import { TallyTab } from './TallyTab';

const TABS = [
  { id: 'entry', label: 'New entry' },
  { id: 'expenses', label: 'Expense bills' },
  { id: 'day', label: 'Day book' },
  { id: 'cash', label: 'Cash book' },
  { id: 'bank', label: 'Bank book' },
  { id: 'ledger', label: 'Any ledger' },
  { id: 'trial', label: 'Trial balance' },
  { id: 'profit', label: 'Profit and loss' },
  { id: 'balance', label: 'Balance sheet' },
  { id: 'match', label: 'Match bank' },
  { id: 'tally', label: 'Tally file' },
  { id: 'close', label: 'Close a month' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function AccountsPage({ notify }: ModuleProps) {
  const [tab, setTab] = useState<TabId>('entry');
  const [period, setPeriod] = useState(() => quickPeriod('month'));
  const ok = periodError(period) === null;
  const dated = !['entry', 'expenses', 'match', 'close'].includes(tab);
  const view = useBooks(ok && dated ? period : null);

  return (
    <Page icon={BookOpen} title="Accounts" hint="Bills, lots, returns and staff money come here on their own. Add only what has no other page.">
      <Tabs value={tab} options={TABS} onChange={setTab} />
      {dated ? <PeriodPicker value={period} onChange={setPeriod} /> : null}
      {tab === 'entry' ? <EntryTab notify={notify} /> : null}
      {tab === 'expenses' ? <ExpenseTab notify={notify} /> : null}
      {tab === 'close' ? <CloseTab notify={notify} /> : null}
      {tab === 'match' ? <BankTab notify={notify} /> : null}
      {ok && dated ? (
        <Loaded view={view}>
          {(vouchers) => <DatedTab tab={tab} books={{ vouchers, period }} notify={notify} />}
        </Loaded>
      ) : null}
    </Page>
  );
}

function DatedTab({ tab, books, notify }: { tab: TabId; books: { vouchers: readonly Voucher[]; period: Period }; notify: Notify }) {
  switch (tab) {
    case 'day': return <DayBook {...books} notify={notify} />;
    case 'cash': return <LedgerTab key="cash" {...books} fixed="cash" />;
    case 'bank': return <LedgerTab key="bank" {...books} fixed="bank" />;
    case 'ledger': return <LedgerTab key="any" {...books} />;
    case 'trial': return <TrialTab {...books} />;
    case 'profit': return <ProfitTab {...books} />;
    case 'balance': return <BalanceTab {...books} />;
    case 'tally': return <TallyTab {...books} />;
    default: return null;
  }
}
