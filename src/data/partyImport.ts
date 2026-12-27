import { gstinCheckOk, isGstin, STATES } from '../domain/gstin';
import type { Paise } from '../domain/money';
import { isValidMobile } from '../lib/util';
import { parseRupees } from './purchase';
import { findColumns } from './stockImport';
import type { Party } from './types';

/* Vendors, customers and retailers from an Excel or CSV file. */

type Column = 'name' | 'mobile' | 'gstin' | 'state' | 'address' | 'limit' | 'days';
const HEADS: Record<Column, readonly string[]> = {
  name: ['Name', 'party name', 'vendor', 'vendor name', 'customer', 'customer name', 'party', 'shop name'],
  mobile: ['Mobile', 'mobile no', 'mobile number', 'phone', 'phone no', 'contact', 'whatsapp'],
  gstin: ['GSTIN', 'gst no', 'gst number', 'gst'],
  state: ['State', 'state code', 'state name'],
  address: ['Address', 'city', 'place'],
  limit: ['Udhaar limit', 'credit limit', 'limit'],
  days: ['Credit days', 'days', 'due days'],
};
export const PARTY_TEMPLATE: string[][] = [
  (Object.keys(HEADS) as Column[]).map((c) => HEADS[c][0]!),
  ['Jaipur Mojdi', '9876543210', '', 'Rajasthan', 'Johari Bazar, Jaipur', '50000', '30'],
];

export interface PartyRow {
  row: number;
  name: string;
  mobile: string;
  gstin: string;
  stateCode: string;
  address: string;
  creditLimit: Paise;
  creditDays: number;
  errors: string[];
}

export function checkParties(rows: readonly (readonly string[])[], kind: 'vendor' | 'customer' | 'retailer', parties: readonly Party[], left: ReadonlySet<number> = new Set()): { error: string | null; rows: PartyRow[] } {
  const found = findColumns<Column>(rows, HEADS, ['name']);
  if (!found || found.missing.length > 0) return { error: 'No column "Name" was found. Use the template.', rows: [] };
  const filled = rows.map((r, i) => ({ r, row: i + 1 })).slice(found.row + 1).filter((x) => x.r.some((c) => c.trim() !== ''));
  if (filled.length === 0) return { error: 'There are no rows under the headings', rows: [] };
  if (filled.length > 3000) return { error: 'Bring in at most 3000 rows at a time', rows: [] };
  const own = parties.filter((p) => p.kind === kind);
  const mobiles = new Map<string, string>(own.flatMap((p) => (p.mobile ? [[p.mobile, 'in the shop'] as const] : [])));
  const names = new Map<string, string>(own.flatMap((p) => (p.mobile ? [] : [[p.name.toLowerCase(), 'in the shop'] as const])));
  return {
    error: null,
    rows: filled.map(({ r, row }): PartyRow => {
      const cell = (c: Column) => (found.at[c] === undefined ? '' : (r[found.at[c]] ?? '').trim());
      const errors: string[] = [];
      const name = cell('name').replace(/\s+/g, ' ');
      let mobile = cell('mobile').replace(/\.0+$/, '').replace(/\D/g, '');
      if (mobile.length > 10) mobile = mobile.replace(/^(0|91|091)(?=\d{10}$)/, '');
      const gstin = cell('gstin').replace(/\s/g, '').toUpperCase();
      const state = cell('state').toLowerCase();
      const code = Object.entries(STATES).find(([c, s]) => state === c || state === String(Number(c)) || state === s.toLowerCase())?.[0] ?? '';
      const limit = cell('limit') === '' ? 0 : parseRupees(cell('limit'));
      const days = cell('days') === '' ? 0 : Number(cell('days'));
      if (!name) errors.push('Name is empty');
      if (cell('mobile') && !isValidMobile(mobile)) errors.push(`Mobile "${cell('mobile')}" is not 10 digits starting 6 to 9`);
      if (gstin && (!isGstin(gstin) || !gstinCheckOk(gstin))) errors.push(`GSTIN "${gstin}" is not right`);
      if (state && !code) errors.push(`State "${cell('state')}" is not known`);
      if (gstin && code && gstin.slice(0, 2) !== code) errors.push('The state does not fit the GSTIN');
      if (limit === null) errors.push('The udhaar limit is not an amount');
      if (!Number.isInteger(days) || days < 0 || days > 365) errors.push('Credit days must be 0 to 365');
      if (!left.has(row)) {
        const [map, key] = mobile ? [mobiles, mobile] : [names, name.toLowerCase()];
        const before = key ? map.get(key) : undefined;
        if (before) errors.push(`${mobile ? 'This mobile' : 'This name'} is already ${before}`);
        else if (key) map.set(key, `in row ${row}`);
      }
      return { row, name, mobile, gstin, stateCode: gstin ? gstin.slice(0, 2) : code, address: cell('address'), creditLimit: limit ?? 0, creditDays: days || 0, errors };
    }),
  };
}
