import { nowIso, uid } from '../lib/util';

/*
 * One file with everything this browser keeps for the shop. The text of each storage key is copied
 * as it is, so a module added later is in the backup without a change here.
 */

export const BACKUP_VERSION = 1;
export const DATA_KEY = 'fos-data-v1';
const COUNTER_KEY = 'fos-counter-v1';
/** Neither saved nor cleared: the wrong-PIN lock of this device, or a restore would undo it, and what the customer screen shows at the moment. */
const SKIP = new Set(['fos-pin-tries', 'fos-mode', 'fos-display-v1']);

export const isShopKey = (key: string): boolean => key.startsWith('fos-') && !SKIP.has(key);

export interface BackupFile {
  app: 'footwear-os';
  version: number;
  createdAt: string;
  checksum: string;
  data: Record<string, string>;
}

type Storage = Pick<globalThis.Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

export function readShopKeys(storage: Storage): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    const value = key && isShopKey(key) ? storage.getItem(key) : null;
    if (key && value !== null) out[key] = value;
  }
  return out;
}

/** CRC-32. Finds a cut or damaged file; it is no protection against someone editing it on purpose. */
export function checksum(data: Record<string, string>, createdAt: string): string {
  const text = JSON.stringify([createdAt, ...Object.keys(data).sort().map((k) => [k, data[k]])]);
  let crc = ~0;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (~crc >>> 0).toString(16).padStart(8, '0');
}

export function makeBackup(storage: Storage, createdAt = nowIso()): BackupFile {
  const data = readShopKeys(storage);
  return { app: 'footwear-os', version: BACKUP_VERSION, createdAt, checksum: checksum(data, createdAt), data };
}

// ------------------------------------------------------------------------------ checking

type Json = Record<string, unknown>;
const isObject = (x: unknown): x is Json => typeof x === 'object' && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === 'string' && x !== '';
const isMoney = (x: unknown): boolean => Number.isSafeInteger(x);
const isDate = (x: unknown): boolean => typeof x === 'string' && !Number.isNaN(Date.parse(x));

const LISTS = [
  'staff', 'designs', 'variants', 'batches', 'movements', 'purchases', 'bills', 'shifts', 'cashMovements', 'audit',
  'parties', 'locations', 'salesReturns', 'creditNotes', 'vouchers', 'stockCounts', 'lotCorrections',
] as const;
/** Lists that files saved by the first two versions of the app do not have. */
const NEWER_LISTS = new Set<string>(['parties', 'locations', 'salesReturns', 'creditNotes', 'vouchers', 'stockCounts', 'lotCorrections', 'purchases']);

function checkShopData(state: Json, version: number): string | null {
  if (!isObject(state.settings) || !isText(state.settings.businessName)) return 'the shop settings are missing';
  for (const list of LISTS) {
    const rows = state[list];
    if (rows === undefined && version < 3 && NEWER_LISTS.has(list)) continue;
    if (!Array.isArray(rows)) return `the list of ${list} is missing`;
    if (!rows.every((r) => isObject(r) && isText(r.id))) return `the list of ${list} has a broken row`;
    if (new Set(rows.map((r) => (r as Json).id)).size !== rows.length) return `the list of ${list} has the same row twice`;
  }
  const rows = (list: (typeof LISTS)[number]) => (state[list] ?? []) as Json[];
  if (!rows('staff').every((s) => isText(s.name) && /^\d{4}$/.test(String(s.pin)))) return 'a staff member has no name or PIN';
  if (!rows('staff').some((s) => s.role === 'owner' && !s.inactive)) return 'there is no owner in it, so nobody could open the shop';
  const goodBill = (b: Json) =>
    isText(b.billNo) && isDate(b.billedAt) && isMoney(b.total) && Array.isArray(b.payments) && Array.isArray(b.byRate) && Array.isArray(b.lines) &&
    b.lines.every((l) => isObject(l) && isMoney(l.qty) && isMoney(l.gross) && isMoney(l.taxable) && isMoney(l.landedCost));
  if (!rows('bills').every(goodBill)) return 'a bill is broken';
  if (!rows('movements').every((m) => isText(m.batchId) && isMoney(m.qty))) return 'a stock entry is broken';
  if (!rows('batches').every((b) => isText(b.variantId) && isMoney(b.landedCost) && isDate(b.receivedAt))) return 'a lot is broken';
  const balanced = (v: Json) =>
    Array.isArray(v.lines) && isDate(v.at) && v.lines.every((l) => isObject(l) && isMoney(l.amount)) && v.lines.reduce((a: number, l: Json) => a + (l.amount as number), 0) === 0;
  if (!rows('vouchers').every(balanced)) return 'an accounts entry does not balance';
  if (!rows('salesReturns').every((r) => Array.isArray(r.lines) && isMoney(r.total) && isDate(r.at))) return 'a return is broken';
  if (!isObject(state.billSeq)) return 'the bill numbers are missing';
  return null;
}

export interface BackupSummary {
  createdAt: string;
  business: string;
  live: boolean;
  staff: number;
  parties: number;
  designs: number;
  bills: number;
  lastBill: { no: string; at: string } | null;
  returns: number;
  purchases: number;
  entries: number;
  /** Modules with their own data in the file. */
  keys: string[];
}

export type Checked = { ok: true; file: BackupFile; summary: BackupSummary } | { ok: false; error: string };

export const MAX_FILE_BYTES = 30_000_000;

/** Reads a file without changing anything. dataVersion is the version of the shop data this app understands. */
export function checkBackup(text: string, dataVersion: number): Checked {
  const no = (error: string): Checked => ({ ok: false, error });
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return no('This file is damaged or is not a backup. Nothing was changed.');
  }
  if (!isObject(raw) || raw.app !== 'footwear-os' || !isObject(raw.data)) return no('This is not a Footwear OS backup. Nothing was changed.');
  if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION) return no('This backup was made by a newer version of the app. Update the app first.');
  if (!isText(raw.createdAt) || !isDate(raw.createdAt) || !Object.values(raw.data).every((v) => typeof v === 'string')) return no('This backup is damaged. Nothing was changed.');
  const data = raw.data as Record<string, string>;
  if (checksum(data, raw.createdAt) !== raw.checksum) return no('This backup is damaged or was changed after it was saved. Nothing was changed.');

  let shop: { state: Json; version: number } | null = null;
  for (const [key, value] of Object.entries(data)) {
    if (!isShopKey(key)) return no(`This backup has a part that does not belong to the shop (${key}). Nothing was changed.`);
    let part: unknown;
    try {
      part = JSON.parse(value);
    } catch {
      part = null;
    }
    if (!isObject(part) || !isObject(part.state)) return no(`A part of this backup cannot be read (${key}). Nothing was changed.`);
    if (key === DATA_KEY) shop = { state: part.state, version: Number(part.version ?? 0) };
  }
  if (!shop) return no('This backup has no shop data in it. Nothing was changed.');
  if (shop.version > dataVersion) return no('This backup was made by a newer version of the app. Update the app first.');
  const problem = checkShopData(shop.state, shop.version);
  if (problem) return no(`This backup cannot be used: ${problem}. Nothing was changed.`);

  const s = shop.state;
  const count = (list: (typeof LISTS)[number]) => ((s[list] ?? []) as Json[]).length;
  const bills = [...(s.bills as { billNo: string; billedAt: string }[])].sort((a, b) => b.billedAt.localeCompare(a.billedAt));
  return {
    ok: true,
    file: { app: 'footwear-os', version: raw.version, createdAt: raw.createdAt, checksum: String(raw.checksum), data },
    summary: {
      createdAt: raw.createdAt, business: String((s.settings as Json).businessName), live: Boolean((s.settings as Json).live), staff: count('staff'), parties: count('parties'), designs: count('designs'), bills: bills.length,
      lastBill: bills[0] ? { no: bills[0].billNo, at: bills[0].billedAt } : null, returns: count('salesReturns'), purchases: count('purchases'),
      entries: count('vouchers'), keys: Object.keys(data),
    },
  };
}

// ----------------------------------------------------------------------------- restoring

interface ShopState {
  settings: { gstin?: string; seriesPrefix?: string; live?: boolean };
  billSeq: Record<string, number>;
  returnSeq?: Record<string, number>;
  bills: { id: string }[];
  audit: unknown[];
}

const shopState = (data: Record<string, string>): ShopState | null => {
  try {
    return (JSON.parse(data[DATA_KEY] ?? '') as { state: ShopState }).state;
  } catch {
    return null;
  }
};

/** Bills on this device that the file does not have, and that a restore would remove. */
export function billsLost(current: Record<string, string>, file: BackupFile): number {
  const inFile = new Set(shopState(file.data)?.bills.map((b) => b.id));
  return (shopState(current)?.bills ?? []).filter((b) => !inFile.has(b.id)).length;
}

/**
 * The text to write for each key. Two things differ from the file: nobody is logged in, and bill and
 * return numbers go on from the higher count, because a number already given to a customer must
 * never be used again.
 */
export function prepareRestore(file: BackupFile, current: Record<string, string>, staffId: string, note: string): Record<string, string> {
  const next = { ...file.data };
  const part = JSON.parse(next[DATA_KEY]!) as { state: ShopState; version: number };
  const now = shopState(current);
  const s = part.state;
  const sameShop = now && now.settings.gstin === s.settings.gstin && now.settings.seriesPrefix === s.settings.seriesPrefix && Boolean(now.settings.live) === Boolean(s.settings.live);
  if (sameShop) {
    const higher = (a: Record<string, number> = {}, b: Record<string, number> = {}) =>
      Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, Math.max(a[k] ?? 0, b[k] ?? 0)]));
    s.billSeq = higher(s.billSeq, now.billSeq);
    if (s.returnSeq || now.returnSeq) s.returnSeq = higher(s.returnSeq, now.returnSeq);
  }
  s.audit = [{ id: uid(), at: nowIso(), kind: 'module', text: note, staffId }, ...s.audit];
  next[DATA_KEY] = JSON.stringify(part);
  if (next[COUNTER_KEY]) {
    const counter = JSON.parse(next[COUNTER_KEY]) as { state: Record<string, unknown> };
    counter.state.activeStaffId = null;
    next[COUNTER_KEY] = JSON.stringify(counter);
  }
  return next;
}

/** All or nothing: when the browser runs out of space, the old data is put back. */
export function writeShopKeys(storage: Storage, next: Record<string, string>): void {
  const before = readShopKeys(storage);
  const replace = (data: Record<string, string>) => {
    for (const key of Object.keys(readShopKeys(storage))) storage.removeItem(key);
    for (const [key, value] of Object.entries(data)) storage.setItem(key, value);
  };
  try {
    replace(next);
  } catch {
    replace(before);
    throw new Error('This browser does not have enough space for this backup. Nothing was changed.');
  }
}

export const REMIND_DAYS = 7;

export function backupReminder(lastBackupAt: string | null, now = new Date()): string | null {
  if (!lastBackupAt) return 'No backup was ever saved from this device. If this computer breaks, everything is lost.';
  const days = Math.floor((now.getTime() - Date.parse(lastBackupAt)) / 86_400_000);
  return days > REMIND_DAYS ? `The last backup is ${days} days old. Save a new one today.` : null;
}
