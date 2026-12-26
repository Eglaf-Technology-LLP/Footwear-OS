import { useSyncExternalStore } from 'react';

/** #/counter, #/order?id=12 … App.tsx decides which screen a route opens. */
export type Route = string;

const path = () => window.location.hash.replace(/^#\/?/, '');

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, () => path().split('?')[0] || 'counter', () => 'counter');
}

/** One value after the ? of the address, for links that open a certain record. */
export function useRouteParam(name: string): string | null {
  return useSyncExternalStore(subscribe, () => new URLSearchParams(path().split('?')[1] ?? '').get(name), () => null);
}

export function go(route: Route): void {
  window.location.hash = `/${route}`;
}
