import { AUTH_KEY, readAnswer, separateClient, supabase, supabaseApi } from './api';
import { Engine, useLive, type Cache, type Saved } from './engine';
import { waiting, useOutbox } from './outbox';
import { useApprovals, useCounter } from '../data/store';
import { idb } from '../lib/idb';

/* Logging in and out, starting a shop, and turning a browser into a counter. */

const DB = 'footwear-os-live';
const cache: Cache = {
  load: () => idb(DB, 'readonly', (s) => s.get('last') as IDBRequest<Saved | undefined>),
  save: (saved) => idb(DB, 'readwrite', (s) => s.put(saved, 'last')),
};

let engine: Engine | null = null;
export const theEngine = (): Engine => (engine ??= new Engine(supabaseApi(supabase()), cache));

/** Set while this page itself ends the login, so that it is not reported as a surprise. */
let leaving = false;

/** The person in the stored login. Read directly, because with no internet an old login cannot be renewed. */
function storedUser(): { id: string; is_anonymous?: boolean } | null {
  try {
    return (JSON.parse(localStorage.getItem(AUTH_KEY) ?? '') as { user?: { id: string; is_anonymous?: boolean } }).user ?? null;
  } catch {
    return null;
  }
}

/** The link in a "confirm your e-mail" message comes back here with its answer in the address. It must not stay there. */
function noteFromLink(): string {
  const { hash } = window.location;
  if (!/access_token=|error_code=/.test(hash)) return '';
  window.location.hash = '';
  return hash.includes('error_code=') ? 'This link is used or too old. Try to log in; if that does not work, sign up again.' : 'Your e-mail is confirmed. Log in now.';
}

export async function boot(): Promise<void> {
  const note = noteFromLink();
  if (navigator.locks && !(await holdTab())) return useLive.setState({ phase: 'other_tab' });
  // Ask the browser not to clear unsent bills when the disk is full.
  void navigator.storage?.persist?.().catch(() => false);
  supabase().auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT' && !leaving) useLive.setState({ phase: 'login', note: 'The login of this device ended. Unsent papers are still kept here.' });
  });
  const { data } = await supabase().auth.getSession();
  const user = data.session?.user ?? storedUser();
  if (user) await theEngine().start(user.id, user.is_anonymous ?? false);
  else useLive.setState({ phase: 'login', note });
}

/** Two tabs would give two bills the same number. The lock ends by itself when the tab closes. */
function holdTab(): Promise<boolean> {
  return new Promise((resolve) => {
    void navigator.locks.request('footwear-os-live', { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock ? new Promise<never>(() => undefined) : undefined;
    });
  });
}

export async function login(email: string, password: string): Promise<void> {
  const { data, error } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
  if (error) {
    if (error.code === 'invalid_credentials') throw new Error('Wrong e-mail or password');
    if (error.code === 'email_not_confirmed') throw new Error('This e-mail is not confirmed yet');
    if (!error.status) throw new Error('No internet. The first login needs it.');
    throw new Error(error.message);
  }
  useLive.setState({ note: '' }); // it was about the login page
  await theEngine().start(data.user.id);
}

/**
 * A manager makes their own login with the code from the owner. 'confirm': the project asks for a
 * confirmed e-mail first, so the code is entered after that.
 */
export async function signUpWithCode(email: string, password: string, code: string): Promise<'in' | 'confirm'> {
  if (password.length < 8) throw new Error('The password must have at least 8 letters or digits');
  const { data, error } = await supabase().auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: window.location.origin } });
  if (error) {
    if (error.code === 'user_already_exists' || error.code === 'email_exists') throw new Error('This e-mail already has a login. Go back, log in, and enter the code there.');
    if (error.code === 'signup_disabled') throw new Error('In Supabase, open Authentication, then Sign In / Providers, turn on "Allow new users to sign up", and try again');
    if (!error.status) throw new Error('No internet. The first login needs it.');
    throw new Error(error.message);
  }
  if (!data.session || !data.user) return 'confirm';
  let refused = '';
  try {
    await redeem(code);
  } catch (e) {
    refused = e instanceof Error ? e.message : 'The code was not accepted';
  }
  await theEngine().start(data.user.id);
  // The login exists now, so the code is entered again on the next screen.
  if (refused) useLive.setState({ note: refused });
  return 'in';
}

const redeem = async (code: string): Promise<void> => void readAnswer(await supabase().rpc('redeem_invite', { p_code: code }));

/** For someone who is logged in but belongs to no shop yet. */
export async function enterCode(code: string): Promise<void> {
  await redeem(code);
  await theEngine().sync({ force: true });
}

export const unsent = (): number => waiting(useOutbox.getState().items).length;

export async function logout(): Promise<void> {
  if (unsent() > 0) throw new Error('Some papers have not reached the server yet. Stay logged in until they have.');
  await leave();
}

/** Also for a counter that was turned off: its unsent papers stay here until it is linked again. */
export async function leave(): Promise<void> {
  leaving = true;
  await supabase().auth.signOut({ scope: 'local' });
  await idb(DB, 'readwrite', (s) => s.delete('last')).catch(() => undefined);
  restart();
}

/** The next login must not find the last person still at the counter, or their half-made bill. */
function restart(): void {
  // Closed first: a PIN pad shown on the page that is about to go would swallow the digits.
  useLive.setState({ phase: 'starting' });
  useCounter.getState().setActiveStaff(null);
  useCounter.getState().clearCart();
  useCounter.setState({ held: [], quoteToBill: null });
  useApprovals.setState({ requests: [] });
  window.location.hash = '';
  window.location.reload();
}

export async function createShop(shop: { name: string; legalName: string; state: string; gstin: string; ownerName: string; noGst: boolean }): Promise<void> {
  readAnswer(
    await supabase().rpc('create_business', {
      p_name: shop.name, p_legal_name: shop.legalName, p_state_code: shop.state, p_gstin: shop.gstin || null, p_owner_name: shop.ownerName,
    }),
  );
  await theEngine().sync({ force: true });
  const firm = useLive.getState().snapshot?.firms[0];
  // Composition and unregistered shops may not put GST on a bill.
  if (shop.noGst && firm) await theEngine().change((api) => api.update('firms', firm.id, { is_composition: true }));
}

export interface CounterChoice {
  /** An existing counter whose browser was lost or changed. */
  replace?: string;
  name: string;
  locationId: string;
  series: string;
}

/**
 * Gives this browser the login of a counter and ends the owner's login on it. The counter's login has
 * no password: it lives only in this browser, and the owner can turn it off.
 */
export async function becomeCounter(choice: CounterChoice): Promise<void> {
  const snapshot = useLive.getState().snapshot;
  if (snapshot?.role !== 'owner') throw new Error('Only the owner can set up a counter');
  const kept = useOutbox.getState();
  if (unsent() > 0 && kept.owner !== `device:${choice.replace ?? ''}`) {
    throw new Error('This browser still holds unsent papers. Link it to the counter they belong to, or send them first.');
  }
  if (!/^[A-Z0-9]{2,4}$/.test(choice.series)) throw new Error('The bill series must be 2 to 4 letters or digits');
  const fresh = separateClient();
  const { data, error } = await fresh.auth.signInAnonymously();
  if (error || !data.session || !data.user) {
    if (error?.code === 'anonymous_provider_disabled') {
      throw new Error('In Supabase, open Authentication, then Sign In / Providers, turn on "Allow anonymous sign-ins", and try again');
    }
    throw new Error(error?.message ?? 'The login of the counter could not be made');
  }
  const api = supabaseApi(supabase());
  const user = data.user.id;
  await api.insert('business_members', { business_id: snapshot.business.id, user_id: user, role: 'device' });
  try {
    if (choice.replace) await api.update('devices', choice.replace, { auth_user_id: user, approved: true });
    else {
      await api.insert('devices', {
        business_id: snapshot.business.id, location_id: choice.locationId, name: choice.name.trim() || `Counter ${choice.series}`, series_prefix: choice.series,
        approved: true, auth_user_id: user,
      });
    }
  } catch (e) {
    await api.remove('business_members', { business_id: snapshot.business.id, user_id: user }).catch(() => undefined);
    throw e instanceof Error && e.message.includes('series_prefix') ? new Error(`The series ${choice.series} is already used by another counter`) : e;
  }
  leaving = true;
  await supabase().auth.signOut({ scope: 'local' });
  const { access_token, refresh_token } = data.session;
  const { error: failed } = await supabase().auth.setSession({ access_token, refresh_token });
  if (failed) throw new Error(`${failed.message}. Log in again and link this browser to ${choice.series}.`);
  restart();
}
