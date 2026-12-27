import { reorder } from './reorder';
import { stockPapers } from './stockPapers';
import { transfers } from './transfers';
import type { LiveModule } from './types';

/** Every connected module. Add yours on its own line. */
export const LIVE_MODULES: readonly LiveModule<never>[] = [
  stockPapers,
  transfers,
  reorder,
];

export const modulesOf = (route: string, counter: boolean): readonly LiveModule<never>[] =>
  LIVE_MODULES.filter((m) => (counter ? m.counter : m.office).includes(route));
