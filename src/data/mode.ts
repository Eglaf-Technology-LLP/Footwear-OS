/**
 * Demo or live. With no Supabase project in .env the app is the demo. With one, it opens on the
 * login, and this browser can still switch to the demo. The two never share stored data.
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const inBrowser = typeof window !== 'undefined' && typeof localStorage !== 'undefined';
const MODE = 'fos-mode';

export const SUPABASE = url && key ? { url, key } : null;

/** Fixed for as long as the page is open; changing it opens the page again. */
export const LIVE = inBrowser && SUPABASE !== null && localStorage.getItem(MODE) !== 'demo';

/** The demo is chosen in a browser that could also be live. */
export const CAN_LEAVE_DEMO = inBrowser && SUPABASE !== null && !LIVE;

/** Storage names of the live shop differ, so demo data can never be taken for real data. */
export const storageName = (name: string): string => (LIVE ? name.replace(/^fos-/, 'foslive-') : name);

export function openMode(mode: 'demo' | 'live'): void {
  if (mode === 'demo') localStorage.setItem(MODE, 'demo');
  else localStorage.removeItem(MODE);
  window.location.hash = '';
  window.location.reload();
}
