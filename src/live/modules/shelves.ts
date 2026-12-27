import { shelfKey, useShelves } from '../../data/shelves';
import type { LiveModule } from './types';

/** Where each design stands. Kept on the device, so a counter can look it up without internet. No screen waits for it. */
export const shelves: LiveModule<{ design_id: string; location_id: string; shelf: string }[]> = {
  name: 'shelves', counter: [], office: [], fn: 'stock_shelves', always: true,
  fill: (rows) => {
    useShelves.setState({ at: Object.fromEntries(rows.map((r) => [shelfKey(r.design_id, r.location_id), r.shelf])) });
  },
};
