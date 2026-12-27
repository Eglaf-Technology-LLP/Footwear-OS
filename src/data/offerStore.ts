import { checkOffer, type Offer } from '../domain/offers';
import { uid } from '../lib/util';
import { createModuleStore } from './moduleStore';
import { useData } from './store';

interface OfferState {
  offers: Offer[];
  saveOffer: (offer: Omit<Offer, 'id' | 'createdBy'> & { id?: string }, staffId: string) => void;
}

/** Offers are the owner's decision made in advance, so they need no approval at the counter. */
export const useOffers = createModuleStore<OfferState>('offers', (set, get) => ({
  offers: [],
  saveOffer: (offer, staffId) => {
    if (useData.getState().staff.find((s) => s.id === staffId)?.role !== 'owner') throw new Error('Only the owner can make offers');
    const saved: Offer = { ...offer, id: offer.id ?? uid(), createdBy: staffId };
    const error = checkOffer(saved);
    if (error) throw new Error(error);
    const { offers } = get();
    if (saved.code && saved.active && offers.some((o) => o.id !== saved.id && o.active && o.code === saved.code)) throw new Error('Another running offer has this code');
    set({ offers: offers.some((o) => o.id === saved.id) ? offers.map((o) => (o.id === saved.id ? saved : o)) : [saved, ...offers] });
    useData.getState().log('settings_changed', `Offer ${saved.name} ${saved.active ? 'saved' : 'stopped'}`, staffId);
  },
}));
