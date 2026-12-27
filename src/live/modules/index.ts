import { reorder } from './reorder';
import { stockPapers } from './stockPapers';
import { transfers } from './transfers';
import { ACCOUNTS, BACKUP, GST, PAYABLES, REPORTS } from './money';
import { customers, points } from './customers';
import { online } from './online';
import { team } from './team';
import { karigar } from './karigar';
import { brands } from './brands';
import { kept } from './kept';
import { shelves } from './shelves';
import { orders } from './orders';
import type { LiveModule } from './types';
import { wholesale } from './wholesale';
import { care } from './care';
import { counterWork } from './counterWork';
import { collect, desk, selling } from './selling';

/** Every connected module. Add yours on its own line. */
export const LIVE_MODULES: readonly LiveModule<never>[] = [
  stockPapers,
  transfers,
  reorder,
  PAYABLES, ACCOUNTS, GST, REPORTS, BACKUP,
  points,
  customers,
  team,
  online,
  kept, // after online: it adds only the office cash that is not in a listed bill
  orders,
  wholesale,
  karigar,
  shelves,
  brands,
  selling, desk, collect,
  care,
  counterWork,
];

export const modulesOf = (route: string, counter: boolean): readonly LiveModule<never>[] =>
  LIVE_MODULES.filter((m) => (counter ? m.counter : m.office).includes(route));
