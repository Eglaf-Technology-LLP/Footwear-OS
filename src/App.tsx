import { useCallback, useEffect, useState } from 'react';
import { Footprints, LayoutDashboard, RefreshCw, RotateCcw, Wifi, WifiOff } from 'lucide-react';
import { PinPad } from './components/PinPad';
import { StaffBadge, Toast } from './components/ui';
import { CAN_LEAVE_DEMO, LIVE, openMode } from './data/mode';
import { listenForOtherTabs, useApprovals, useCounter, useData, usePurchaseDraft, useStockCount } from './data/store';
import { rehydrateModuleStore, resetModuleStores } from './data/moduleStore';
import { go, useRoute } from './lib/router';
import { MODULES, PINNED } from './modules';
import { isCounter, onSay, useLive } from './live/engine';
import { findByPin } from './live/pin';
import { homeRoute, liveRoutes } from './live/routes';
import { ModuleGate } from './live/ModuleGate';
import { SyncBadge } from './live/SyncBadge';
import { LiveSettingsPage } from './live/LiveSettingsPage';
import { MenuPage } from './features/menu/MenuPage';
import { CatalogPage } from './features/online/CatalogPage';
import { CounterPage } from './features/counter/CounterPage';
import { HomePage } from './features/owner/HomePage';
import { OwnerPage } from './features/owner/OwnerPage';
import { ShiftPage } from './features/shift/ShiftPage';
import { TagsPage } from './features/tags/TagsPage';
import { StockInPage } from './features/stockin/StockInPage';
import { CountPage } from './features/count/CountPage';
import { StockPage } from './features/stock/StockPage';
import { BillsPage } from './features/bills/BillsPage';

const NAV = PINNED.flatMap((route) => MODULES.filter((m) => m.route === route));

type ToastState = { message: string; tone: 'info' | 'warn' | 'error'; key: number } | null;

export function App() {
  const asked = useRoute();
  const counter = useLive(isCounter);
  // An owner's login has no counter, so it opens on the day of the shop, with the list of screens below it.
  const route = LIVE && asked === 'counter' ? homeRoute(counter) : asked;
  const connected = !LIVE || liveRoutes(counter).includes(route);
  const [toast, setToast] = useState<ToastState>(null);
  const notify = useCallback((message: string, tone: 'info' | 'warn' | 'error' = 'info') => {
    setToast({ message, tone, key: Date.now() });
  }, []);
  /** Set when Tags is opened from a lot, so its pairs are already filled in. */
  const [tagLot, setTagLot] = useState<number | null>(null);
  const clearToast = useCallback(() => setToast(null), []);

  useEffect(() => onSay(notify), [notify]);
  useEffect(() => listenForOtherTabs(), []);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => rehydrateModuleStore(e.key);
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const settings = useData((s) => s.settings);
  const staff = useData((s) => s.staff);
  const bills = useData((s) => s.bills);
  const markSynced = useData((s) => s.markSynced);
  const cancelBill = useData((s) => s.cancelBill);
  const requests = useApprovals((s) => s.requests);
  const log = useData((s) => s.log);
  const resetDemo = useData((s) => s.resetDemo);
  const activeStaffId = useCounter((s) => s.activeStaffId);
  const setActiveStaff = useCounter((s) => s.setActiveStaff);
  const online = useCounter((s) => s.online);
  const setOnline = useCounter((s) => s.setOnline);
  const pendingApprovals = useApprovals((s) => s.requests.filter((r) => r.status === 'pending').length);
  const active = staff.find((s) => s.id === activeStaffId);
  const people = useLive((s) => s.snapshot?.staff);
  const pins = (people ?? []).filter((s) => s.has_pin).map((s) => s.id);

  // Offline-first: bills are saved on the device and sent when the internet is back.
  // In the demo the "send" is only shown; in live mode src/live/engine.ts does it.
  const unsynced = bills.filter((b) => !b.synced).map((b) => b.id);
  const unsyncedKey = unsynced.join(',');
  useEffect(() => {
    // Only the counter tab syncs; the owner's phone and a customer's catalog must never write the counter's data.
    if (LIVE || !online || unsyncedKey === '' || route === 'owner' || route === 'catalog') return;
    const ids = unsyncedKey.split(',');
    const t = window.setTimeout(() => markSynced(ids), 1200);
    return () => window.clearTimeout(t);
  }, [online, unsyncedKey, markSynced, route]);

  // A cancellation approved on a phone is applied by the counter, which owns the bill data.
  // (Live, decide_approval() cancels the bill on the server in the same step.)
  useEffect(() => {
    if (LIVE || route === 'owner' || route === 'catalog') return;
    for (const r of requests) {
      if (r.reason !== 'cancel_bill' || r.status !== 'approved' || !r.billId || !r.decidedBy) continue;
      const bill = bills.find((b) => b.id === r.billId);
      if (!bill || bill.status === 'cancelled') continue;
      try {
        cancelBill(bill.id, r.note ?? 'Cancelled', r.decidedBy);
      } catch {
        continue; // pairs of it came back meanwhile: the bill stays
      }
      const who = staff.find((s) => s.id === r.decidedBy)?.name ?? 'Owner';
      notify(`Bill ${bill.billNo} cancelled with ${who}'s approval; stock is back`, 'warn');
    }
  }, [requests, bills, route, cancelBill, staff, notify]);

  const onPin = async (pin: string): Promise<string | null> => {
    const found = LIVE ? await findByPin(pin, useLive.getState().snapshot?.staff ?? []) : null;
    const s = LIVE ? staff.find((x) => x.id === found?.id) : staff.find((x) => x.pin === pin && !x.inactive);
    if (!s) return 'Wrong PIN';
    setActiveStaff(s.id);
    log('staff_switch', `${s.name} took the counter`, s.id);
    notify(`${s.name} is at the counter`);
    return null;
  };

  const live = Boolean(settings.live);
  // In the demo the owner's page is a second phone in another tab, so it opens without the counter's PIN.
  const needsPin = !active && (live || route !== 'owner');
  const isSenior = active?.role === 'owner' || active?.role === 'manager';

  const doReset = () => {
    if (!window.confirm('Reset all demo data (bills, shifts, stock) to the starting point?')) return;
    resetDemo();
    useApprovals.setState({ requests: [] });
    useCounter.getState().clearCart();
    usePurchaseDraft.getState().clearDraft();
    useStockCount.getState().clearCount();
    resetModuleStores();
    setActiveStaff(null);
    go('counter');
  };

  const current = MODULES.find((m) => m.route === route);
  const Module = current?.Component;
  const allowed = !active || !current || current.roles.includes(active.role);
  const known = !connected || route === 'menu' || route === 'count' || Boolean(current);

  // A customer's link: no PIN, no shop screens.
  // (The link of a live shop opens src/live/PublicShop.tsx before anyone is asked to log in, see main.tsx.)
  if (route === 'catalog') return <CatalogPage />;

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-3">
        <div className="flex items-center gap-2 pr-2">
          <div className="rounded-lg bg-indigo-600 p-1.5 text-white">
            <Footprints size={18} />
          </div>
          <div className="hidden leading-tight md:block">
            <div className="text-sm font-semibold">{settings.businessName}</div>
            <div className="text-[11px] text-slate-500">
              {settings.storeName}{settings.seriesPrefix ? ` · counter ${settings.seriesPrefix}` : ''}
            </div>
          </div>
        </div>
        <button type="button" onClick={() => go('menu')} aria-label="All modules" className="rounded-lg bg-slate-100 p-2 text-slate-700 sm:hidden">
          <LayoutDashboard size={16} />
        </button>
        <nav className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {NAV.filter((m) => (!LIVE || liveRoutes(counter).includes(m.route)) && (!active || m.roles.includes(active.role)) && !(live && active && !isSenior && m.route === 'owner')).map(({ route: r, label, icon: Icon }) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                setTagLot(null);
                go(r);
              }}
              className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium ${
                route === r || (r === 'stock' && route === 'count') ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon size={16} />
              <span className="hidden sm:inline">{label}</span>
              {r === 'owner' && pendingApprovals > 0 ? (
                <span className="num absolute -top-0.5 -right-0.5 rounded-full bg-rose-600 px-1.5 text-[10px] font-bold text-white">
                  {pendingApprovals}
                </span>
              ) : null}
            </button>
          ))}
          <button
            type="button"
            onClick={() => go('menu')}
            className={`hidden shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium sm:inline-flex ${
              route === 'menu' || (current?.Component && !PINNED.includes(route)) ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <LayoutDashboard size={16} />
            All
          </button>
        </nav>
        {LIVE ? <SyncBadge /> : null}
        {CAN_LEAVE_DEMO ? <button type="button" onClick={() => openMode('live')} className="shrink-0 rounded-lg px-2 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50">Leave demo</button> : null}
        {live ? null : <button
          type="button"
          onClick={() => setOnline(!online)}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium ${
            online ? 'text-emerald-700 hover:bg-emerald-50' : 'bg-amber-50 text-amber-800'
          }`}
          title="Demo: switch the internet off to see offline billing"
        >
          {online ? <Wifi size={15} /> : <WifiOff size={15} />}
          {online ? (unsynced.length ? <RefreshCw size={13} className="animate-spin" /> : 'Demo') : `Demo, offline · ${unsynced.length} to sync`}
        </button>}
        {live || route !== 'owner' ? (
          active ? (
            <StaffBadge staff={active} {...(LIVE && !counter ? {} : { onClick: () => setActiveStaff(null) })} />
          ) : null
        ) : null}
        {live ? null : <button
          type="button"
          onClick={doReset}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          title="Reset demo data"
          aria-label="Reset demo data"
        >
          <RotateCcw size={16} />
        </button>}
      </header>

      <main className="min-h-0 flex-1">
        {route === 'counter' || !known ? <CounterPage notify={notify} /> : null}
        {connected && route === 'owner' && !live ? <OwnerPage /> : null}
        {connected && route === 'owner' && live && active && isSenior ? <OwnerPage key={active.id} signedIn={active.id} /> : null}
        {connected && ((route === 'owner' && live) || route === 'home') && active && !isSenior ? (
          <p className="p-10 text-center text-slate-600">{active.name} cannot open this page. Ask the owner.</p>
        ) : null}
        {connected && route === 'shift' ? <ShiftPage notify={notify} /> : null}
        {route === 'tags' ? <TagsPage key={tagLot ?? 'all'} notify={notify} initialLot={tagLot} /> : null}
        {connected && route === 'stock-in' ? (
          <StockInPage
            notify={notify}
            onPrintTags={(lotNo) => {
              setTagLot(lotNo);
              go('tags');
            }}
          />
        ) : null}
        {route === 'stock' ? <StockPage notify={notify} /> : null}
        {connected && route === 'count' ? (LIVE ? <ModuleGate route="count"><CountPage notify={notify} /></ModuleGate> : <CountPage notify={notify} />) : null}
        {connected && route === 'home' && active && isSenior ? <HomePage /> : null}
        {route === 'menu' && active ? <MenuPage /> : null}
        {connected ? null : <NotConnected label={current?.label ?? 'This screen'} counter={counter} />}
        {LIVE && route === 'settings' && active ? <LiveSettingsPage notify={notify} /> : null}
        {Module && active && allowed && connected && !(LIVE && route === 'settings') ? (LIVE ? <ModuleGate key={route} route={route}><Module notify={notify} /></ModuleGate> : <Module key={route} notify={notify} />) : null}
        {Module && active && !allowed && connected ? (
          <p className="p-10 text-center text-slate-600">{active.name} cannot open this page. Ask the owner.</p>
        ) : null}
        {route === 'bills' ? <BillsPage notify={notify} /> : null}
      </main>

      {needsPin ? (
        <PinPad title="Who is at the counter?" subtitle={LIVE && !staff.some((s) => !s.inactive && pins.includes(s.id)) ? 'Nobody has a PIN yet. The owner sets PINs in Settings on their own phone.' : 'Enter your 4-digit PIN'} onSubmit={onPin} {...(settings.hidePins ? {} : { hintStaff: staff.filter((s) => !s.inactive) })} />
      ) : null}

      {toast ? <Toast key={toast.key} message={toast.message} tone={toast.tone} onDone={clearToast} /> : null}
    </div>
  );
}

function NotConnected({ label, counter }: { label: string; counter: boolean }) {
  const route = useRoute();
  const elsewhere = liveRoutes(!counter).includes(route);
  return (
    <div className="mx-auto max-w-md p-10 text-center">
      <h1 className="text-lg font-semibold">{label} is not {elsewhere ? 'on this login' : 'connected yet'}</h1>
      <p className="mt-1 text-sm text-slate-600">
        {elsewhere
          ? counter
            ? "Open it from the owner's or a manager's own login."
            : 'Open it on a counter. A bill needs a counter and its shift.'
          : 'It works in the demo, but does not save to the database yet, so it is closed here.'}
      </p>
    </div>
  );
}
