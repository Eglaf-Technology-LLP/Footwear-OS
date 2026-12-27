import { useEffect, type ReactNode } from 'react';
import { theEngine } from './account';
import { isCounter, OLD_DATABASE, useLive } from './engine';
import { modulesOf } from './modules';

/** Opens a screen when the data of its modules is here, so a half-empty screen is never taken for the truth. */
export function ModuleGate({ route, children }: { route: string; children: ReactNode }) {
  const counter = useLive(isCounter);
  const states = useLive((s) => s.modules);
  useEffect(() => {
    void theEngine().want(route);
  }, [route]);
  const mine = modulesOf(route, counter).map((m) => states[m.name] ?? 'loading');
  if (mine.every((s) => s === 'ready')) return children;
  return (
    <p role={mine.includes('loading') ? 'status' : 'alert'} className="p-10 text-center text-sm text-slate-600">
      {mine.includes('old') ? OLD_DATABASE : mine.includes('failed') ? 'No internet, and this screen was not opened on this device yet. It opens when the internet is back.' : 'Loading…'}
    </p>
  );
}
