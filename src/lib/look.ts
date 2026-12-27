import { useSyncExternalStore } from 'react';

/* The colours of this device. Each look is one deep colour, a quiet tint of it for everything around,
   and one bright colour kept for the button that matters. The colours themselves are in index.css. */

export const LOOKS = [
  { id: 'mor', name: 'Mor pankh', about: 'Peacock and marigold', bar: '#063b40' },
  { id: 'jamun', name: 'Jamun', about: 'Plum and pista', bar: '#411540' },
  { id: 'neel', name: 'Neel', about: 'Ink blue and peach', bar: '#0f2462' },
  { id: 'mehendi', name: 'Mehendi', about: 'Henna green and gulabi', bar: '#1d3a14' },
] as const;
export type LookId = (typeof LOOKS)[number]['id'];

const KEY = 'fos-look';
const listeners = new Set<() => void>();
const known = (id: string | null): LookId => LOOKS.find((l) => l.id === id)?.id ?? 'mor';

function read(): LookId {
  try {
    return known(localStorage.getItem(KEY));
  } catch {
    return 'mor';
  }
}

export function applyLook(id: LookId = read()): void {
  document.documentElement.dataset.look = id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', LOOKS.find((l) => l.id === id)!.bar);
}

export function setLook(id: LookId): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Private window: the look lasts until the page is closed.
  }
  applyLook(id);
  listeners.forEach((f) => f());
}

export const useLook = (): LookId =>
  useSyncExternalStore((f) => {
    listeners.add(f);
    return () => listeners.delete(f);
  }, () => known(document.documentElement.dataset.look ?? null));
