import { create } from 'zustand';

/** Lots whose tags must be printed again, handed from the price change to the Tags page. Not kept: a reload forgets it. */
export const useTagJob = create<{ lots: readonly string[] | null }>(() => ({ lots: null }));
