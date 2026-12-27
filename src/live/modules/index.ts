import { karigar } from './karigar';
import { kept } from './kept';
import { orders } from './orders';
import type { LiveModule } from './types';
import { wholesale } from './wholesale';

/** Every connected module. Add yours on its own line. */
export const LIVE_MODULES: readonly LiveModule<never>[] = [
  kept,
  orders,
  wholesale,
  karigar,
];

export const modulesOf = (route: string, counter: boolean): readonly LiveModule<never>[] =>
  LIVE_MODULES.filter((m) => (counter ? m.counter : m.office).includes(route));
