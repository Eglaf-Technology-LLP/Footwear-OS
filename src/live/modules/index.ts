import { customers, points } from './customers';
import { online } from './online';
import { team } from './team';
import type { LiveModule } from './types';

/** Every connected module. Add yours on its own line. */
export const LIVE_MODULES: readonly LiveModule<never>[] = [
  points,
  customers,
  team,
  online,
];

export const modulesOf = (route: string, counter: boolean): readonly LiveModule<never>[] =>
  LIVE_MODULES.filter((m) => (counter ? m.counter : m.office).includes(route));
