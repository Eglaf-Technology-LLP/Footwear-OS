import { useMe } from '../../components/kit';
import { backupReminder } from '../../data/backup';
import { LIVE } from '../../data/mode';
import { isCounter, useLive } from '../../live/engine';
import { liveRoutes } from '../../live/routes';
import { useBackup } from '../../data/backupStore';
import { useData } from '../../data/store';
import { go } from '../../lib/router';
import { GROUP_LOOK, MODULES } from '../../modules';

export function MenuPage() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-5 p-4"><MenuLists /></div>
    </div>
  );
}

/** Every module this person may open, grouped by the work it is for. */
export function MenuLists() {
  const me = useMe();
  const live = useData((s) => s.settings.live);
  const lastBackup = useBackup((s) => s.lastBackupAt);
  const reminder = live && !LIVE && me.role === 'owner' ? backupReminder(lastBackup) : null;
  const counter = useLive(isCounter);
  const connected = (route: string) => !LIVE || liveRoutes(counter).includes(route);
  const all = MODULES.filter((m) => m.roles.includes(me.role));
  const mine = all.filter((m) => connected(m.route));
  // Billing and stock entry are missing on one of the two logins on purpose, so they are not "later".
  const later = all.filter((m) => !connected(m.route) && ![...liveRoutes(true), ...liveRoutes(false)].includes(m.route));
  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">Everything, {me.name}</h1>
      {reminder ? (
        <button type="button" onClick={() => go('backup')} className="w-full rounded-2xl bg-amber-50 p-3 text-left text-sm font-medium text-amber-900 ring-1 ring-amber-300">
          {reminder} Open Backup.
        </button>
      ) : null}
      {[...new Set(mine.map((m) => m.group))].map((g) => (
        <section key={g} aria-label={g}>
          <h2 className="mb-2 text-sm font-semibold text-slate-600">{g}</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {mine
              .filter((m) => m.group === g)
              .map((m) => (
                <button
                  key={m.route}
                  type="button"
                  onClick={() => go(m.route)}
                  className="flex items-center gap-3 rounded-2xl bg-white p-3 text-left ring-1 ring-slate-200 transition hover:shadow-md hover:ring-brand-400"
                >
                  <span className={`shrink-0 rounded-xl p-2.5 ${GROUP_LOOK[m.group]}`}><m.icon size={20} /></span>
                  <span>
                    <span className="block text-sm font-semibold">{m.label}</span>
                    <span className="block text-xs text-slate-500">{m.hint}</span>
                  </span>
                </button>
              ))}
          </div>
        </section>
      ))}
      {later.length > 0 ? (
        <section aria-label="Not connected yet" className="text-sm text-slate-500">
          <h2 className="mb-1 font-semibold text-slate-600">Not connected to the database yet</h2>
          {later.map((m) => m.label).join(', ')}
        </section>
      ) : null}
    </>
  );
}
