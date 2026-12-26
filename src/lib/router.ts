import { useSyncExternalStore } from 'react';

export const ROUTES = ['counter', 'owner', 'shift', 'stock-in', 'tags', 'stock', 'count', 'bills'] as const;
export type Route = (typeof ROUTES)[number];

function current(): Route {
  const hash = window.location.hash.replace(/^#\/?/, '');
  return (ROUTES as readonly string[]).includes(hash) ? (hash as Route) : 'counter';
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, current, () => 'counter');
}

export function go(route: Route): void {
  window.location.hash = `/${route}`;
}
