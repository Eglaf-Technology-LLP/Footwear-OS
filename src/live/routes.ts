import { LIVE_MODULES } from './modules';

/** Screens that already read and write the database. All others say so instead of keeping data in the browser. */
const COUNTER = ['counter', 'shift', 'bills', 'returns', 'parties', 'stock', 'tags', 'menu'];
/** The owner's or a manager's own login: approvals and stock, but no billing, because a bill needs a counter's shift. */
const OFFICE = ['owner', 'stock-in', 'tags', 'stock', 'price-change', 'stock-import', 'bills', 'returns', 'parties', 'offers', 'settings', 'menu'];

export const liveRoutes = (counter: boolean): readonly string[] => [...(counter ? COUNTER : OFFICE), ...LIVE_MODULES.flatMap((m) => (counter ? m.counter : m.office))];
export const homeRoute = (counter: boolean): string => (counter ? 'counter' : 'home');
