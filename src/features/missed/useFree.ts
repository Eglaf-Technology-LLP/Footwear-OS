import { useMemo } from 'react';
import { placesFor, useCare, waitingPeople, type Place, type SizeRequest } from '../../data/care';
import { freeByBatch } from '../../data/online';
import { useOnline } from '../../data/onlineStore';
import { useData } from '../../data/store';

/** Pairs free to sell at every place, by lot: without those kept for online and wedding orders. */
export function useFree(): ReadonlyMap<string, ReadonlyMap<string, number>> {
  const movements = useData((s) => s.movements);
  const locations = useData((s) => s.locations);
  const orders = useOnline((s) => s.orders);
  return useMemo(() => new Map(locations.map((l) => [l.id, freeByBatch(movements, orders, l.id, Date.now())])), [movements, locations, orders]);
}

export interface Waiting { request: SizeRequest; places: Place[]; here: boolean }
/** Everyone who waits for a size, and where it is by now. here: at the store where they asked. */
export function useWaiting(): Waiting[] {
  const free = useFree();
  const requests = useCare((s) => s.requests);
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  return useMemo(() => waitingPeople(requests).map((request) => {
    const places = placesFor(request, { designs, variants, batches }, free);
    return { request, places, here: places.some((p) => p.locationId === request.locationId) };
  }), [requests, designs, variants, batches, free]);
}
