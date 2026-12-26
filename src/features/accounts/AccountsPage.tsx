import { useMemo, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { Page, Tabs, type ModuleProps } from '../../components/kit';
import { PeriodPicker } from '../../components/PeriodPicker';
import { allVouchers } from '../../data/books';
import { periodError, quickPeriod } from '../../data/period';
import { useData } from '../../data/store';
import { BankTab } from './BankTab';
import { DayBook, LedgerTab } from './BooksTabs';
import { EntryTab } from './EntryTab';
import { BalanceTab, ProfitTab, TrialTab } from './StatementTabs';
import { TallyTab } from './TallyTab';

const TABS = [
  { id: 'entry', label: 'New entry' },
  { id: 'day', label: 'Day book' },
  { id: 'cash', label: 'Cash book' },
  { id: 'bank', label: 'Bank book' },
  { id: 'ledger', label: 'Any ledger' },
  { id: 'trial', label: 'Trial balance' },
  { id: 'profit', label: 'Profit and loss' },
  { id: 'balance', label: 'Balance sheet' },
  { id: 'match', label: 'Match bank' },
  { id: 'tally', label: 'Tally file' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function AccountsPage({ notify }: ModuleProps) {
  const [tab, setTab] = useState<TabId>('entry');
  const [period, setPeriod] = useState(() => quickPeriod('month'));
  const data = useData();
  const vouchers = useMemo(() => allVouchers(data), [data]);
  const ok = periodError(period) === null;
  const books = { vouchers, period };

  return (
    <Page icon={BookOpen} title="Accounts" hint="Bills, lots, returns and staff money come here on their own. Add only what has no other page.">
      <Tabs value={tab} options={TABS} onChange={setTab} />
      {tab !== 'entry' && tab !== 'match' ? <PeriodPicker value={period} onChange={setPeriod} /> : null}
      {tab === 'entry' ? <EntryTab notify={notify} /> : null}
      {tab === 'match' ? <BankTab notify={notify} vouchers={vouchers} /> : null}
      {ok && tab === 'day' ? <DayBook {...books} notify={notify} /> : null}
      {ok && tab === 'cash' ? <LedgerTab key="cash" {...books} fixed="cash" /> : null}
      {ok && tab === 'bank' ? <LedgerTab key="bank" {...books} fixed="bank" /> : null}
      {ok && tab === 'ledger' ? <LedgerTab key="any" {...books} /> : null}
      {ok && tab === 'trial' ? <TrialTab {...books} /> : null}
      {ok && tab === 'profit' ? <ProfitTab {...books} /> : null}
      {ok && tab === 'balance' ? <BalanceTab {...books} /> : null}
      {ok && tab === 'tally' ? <TallyTab {...books} /> : null}
    </Page>
  );
}
