import { useMe } from '../../components/kit';
import { go } from '../../lib/router';
import { MODULES } from '../../modules';

/** Every module this person may open, grouped by the work it is for. */
export function MenuPage() {
  const me = useMe();
  const mine = MODULES.filter((m) => m.roles.includes(me.role));
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-5 p-4">
        <h1 className="text-xl font-semibold">Everything, {me.name}</h1>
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
                    className="flex items-start gap-3 rounded-2xl bg-white p-3 text-left ring-1 ring-slate-200 hover:ring-indigo-400"
                  >
                    <m.icon size={20} className="mt-0.5 shrink-0 text-indigo-600" />
                    <span>
                      <span className="block text-sm font-semibold">{m.label}</span>
                      <span className="block text-xs text-slate-500">{m.hint}</span>
                    </span>
                  </button>
                ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
