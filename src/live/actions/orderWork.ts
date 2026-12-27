import type { Pay } from '../../data/moneyRules';
import type { Settings } from '../../data/types';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { uid } from '../../lib/util';
import { theEngine } from '../account';
import { ServerError, type Api } from '../api';
import { OLD_DATABASE, useLive } from '../engine';
import { settingsOf, type SnapDevice, type Snapshot } from '../snapshot';

/* Shared by the live work of wholesale, wedding orders and karigar. */

/** The database writes money in paise. */
const RUPEES = [/^Only (\d+) (?:of advance is left|is left to pay|is open after)/, /must be the full (\d+)$/, /must be between 0 and (\d+)$/, /^The balance is (\d+), but \d+/, /^The balance is .*, but (\d+) is/];
export function inRupees(message: string): string {
  return RUPEES.reduce((m, r) => m.replace(r, (all, paise: string) => all.replace(paise, formatINR(Number(paise)))), message);
}

/** engine.post(), with the refusal in rupees. */
export async function post<T>(what: string, typed: object, send: (api: Api, id: string, snapshot: Snapshot) => Promise<T>): Promise<{ id: string; answer: T }> {
  try {
    return await theEngine().post(what, typed, send);
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    throw e instanceof ServerError && e.code === 'PGRST202' ? new Error(OLD_DATABASE) : new Error(inRupees(e.message));
  }
}

const seconds = new Map<string, string>();
/** A second id for the same paper (its bill, its lot, its advance): the same when it is sent again. */
export function second(id: string): string {
  const known = seconds.get(id) ?? uid();
  seconds.set(id, known);
  return known;
}

const sent = new Set<string>();
/** Was this very paper sent before? For server functions that take no id: then look whether it is done. */
export function sentBefore(id: string): boolean {
  if (sent.has(id)) return true;
  sent.add(id);
  return false;
}

/** Counters with an open shift, in the order the office can choose from. */
export const openCounters = (s: Snapshot): SnapDevice[] => {
  const open = new Set(s.shifts.filter((x) => !x.closed_at).map((x) => x.device_id));
  return s.devices.filter((d) => d.approved && open.has(d.id));
};

/** The counter whose drawer is used: the one chosen, or the first that is open, as the screen shows it. */
export function drawer(deviceId: string | undefined): SnapDevice | undefined {
  const { snapshot } = useLive.getState();
  if (!snapshot || snapshot.device) return undefined;
  const open = openCounters(snapshot);
  return open.find((d) => d.id === deviceId) ?? (deviceId ? undefined : open[0]);
}

export function shiftFor(deviceId: string | undefined): string {
  const shift = theEngine().openShift(drawer(deviceId)?.id);
  if (!shift) throw new Error('Open the shift first: this cash goes through the counter drawer');
  return shift;
}

/** The money part of a server call. */
export function payOf(pay: Pay): { how: string; reference: string | null; shift_id: string | null } {
  return { how: pay.how, reference: pay.how === 'cash' || pay.how === 'home' ? null : pay.reference?.trim() || null, shift_id: pay.how === 'cash' ? shiftFor(pay.deviceId) : null };
}

/** Name, GSTIN and address of the firm that owns this place. A shop can have more than one firm. */
export function settingsAt(locationId: string | undefined): Settings {
  const own = useData.getState().settings;
  const { snapshot } = useLive.getState();
  if (!snapshot || !locationId || locationId === own.locationId) return own;
  return settingsOf({ ...snapshot, device: null }, locationId);
}

/** A device row that no login uses: the number series of invoices made in the office. */
export const isOfficeSeries = (d: Pick<SnapDevice, 'approved' | 'linked'>): boolean => d.approved && !d.linked;

/** The series for invoices of this place, or of another place of the same firm. */
export function officeSeries(s: Snapshot, locationId: string): SnapDevice | undefined {
  const firm = (id: string) => s.locations.find((l) => l.id === id)?.firm_id;
  const all = s.devices.filter(isOfficeSeries);
  return all.find((d) => d.location_id === locationId) ?? all.find((d) => firm(d.location_id) === firm(locationId));
}

export function needSeries(locationId: string): string {
  const { snapshot } = useLive.getState();
  const series = snapshot && officeSeries(snapshot, locationId);
  if (!series) throw new Error('First make the number series for office invoices');
  return series.id;
}

/** S1W1, S1W2 … the first that nothing uses. Four letters at most, because return numbers put an R before it. */
export function nextOfficeSeries(s: Snapshot, locationId: string): string {
  const code = s.locations.find((l) => l.id === locationId)?.code ?? 'S1';
  for (let n = 1; ; n++) {
    const series = `${code.slice(0, 2)}W${n}`;
    if (!s.devices.some((d) => d.series_prefix === series)) return series;
  }
}

export async function makeOfficeSeries(locationId: string, series: string): Promise<void> {
  const prefix = series.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,4}$/.test(prefix)) throw new Error('The series must be 2 to 4 letters or digits, like S1W1');
  const place = useLive.getState().snapshot?.locations.find((l) => l.id === locationId)?.name ?? '';
  await post('series', { locationId, prefix }, async (api, id, s) => {
    if (s.devices.some((d) => d.id === id)) return;
    if (s.devices.some((d) => d.series_prefix === prefix)) throw new ServerError(`Series ${prefix} is already in use`, '', true);
    await api.insert('devices', { id, business_id: s.business.id, location_id: locationId, name: `Office, ${place}`, series_prefix: prefix, approved: true });
  });
}
