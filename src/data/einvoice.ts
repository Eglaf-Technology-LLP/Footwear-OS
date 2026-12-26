import type { GstDoc } from './gst';
import { govDate } from './gst';
import { isGstin } from '../domain/gstin';
import type { Paise } from '../domain/money';
import type { Bill, Settings } from './types';

/*
 * E-invoice request in Form GST INV-01, schema version 1.1, with field lengths and patterns from the
 * NIC sandbox page "Generate IRN" (einv-apisandbox.nic.in). E-way details go in its EwbDtls block.
 * Making the IRN and QR needs the portal or a GST provider; this only prepares the file.
 */

export interface Place {
  address: string;
  city: string;
  pin: string;
}

export interface Transport {
  mode: '1' | '2' | '3' | '4';
  km: string;
  vehicle: string;
  docNo: string;
  docDay: string;
  name: string;
  gstin: string;
}

export const EWAY_LIMIT: Paise = 50_000_00;

const safe = (s: string) => s.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
const inRupees = (p: Paise) => p / 100;

/** "Shop 12, Main Bazaar, Jaipur 302001" → "302001". */
export const pinIn = (address: string | undefined): string => /(?:^|\D)([1-9]\d{5})(?!\d)/.exec(address ?? '')?.[1] ?? '';

export function transportErrors(t: Transport, billDay: string): string[] {
  const errors: string[] = [];
  if (!/^\d{1,4}$/.test(t.km) || Number(t.km) > 4000) errors.push('Enter the distance in km (0 to 4000; with 0 the portal works it out)');
  const vehicle = t.vehicle.replace(/[\s-]/g, '');
  if (vehicle && !/^[A-Za-z0-9]{4,20}$/.test(vehicle)) errors.push('The vehicle number is not valid');
  if (t.docNo && !/^[A-Za-z0-9/-]{1,15}$/.test(t.docNo)) errors.push('The transport receipt number can have 15 letters, digits, / or -');
  if (t.docDay && t.docDay < billDay) errors.push('The transport receipt is dated before the bill');
  if (t.gstin && !/^\d{2}[0-9A-Z]{13}$/.test(t.gstin)) errors.push('The transporter GSTIN or ID must be 15 characters');
  if (t.mode === '1' && !vehicle && !t.gstin) errors.push('Enter the vehicle number, or the transporter GSTIN');
  if (t.mode !== '1' && !t.docNo) errors.push('Enter the transport receipt number');
  return errors;
}

const ewb = (t: Transport) => {
  const vehicle = t.vehicle.replace(/[\s-]/g, '').toUpperCase();
  return {
    Distance: Number(t.km),
    TransMode: t.mode,
    ...(t.gstin ? { TransId: t.gstin } : {}),
    ...(safe(t.name).length >= 3 ? { TransName: safe(t.name).slice(0, 100) } : {}),
    ...(t.docNo ? { TransDocNo: t.docNo, ...(t.docDay ? { TransDocDt: govDate(t.docDay, '/') } : {}) } : {}),
    ...(vehicle ? { VehNo: vehicle, VehType: 'R' } : {}),
  };
};

export function eInvoice(bill: Bill, doc: GstDoc, settings: Settings, seller: Place, buyer: Place, transport: Transport | null): { errors: string[]; json?: Record<string, unknown> } {
  const errors: string[] = [];
  if (bill.status === 'cancelled') errors.push('This bill is cancelled');
  if (bill.docType !== 'tax_invoice') errors.push('A composition shop does not make e-invoices');
  if (doc.supply !== 'b2b') errors.push('E-invoice is only for a customer with a GSTIN');
  if (!isGstin(settings.gstin)) errors.push('The shop GSTIN in Settings is not valid');
  for (const [who, p] of [['Shop', seller], ['Customer', buyer]] as const) {
    if (safe(p.address).length < 1) errors.push(`${who}: enter the address`);
    if (safe(p.city).length < 3) errors.push(`${who}: enter the town`);
    if (!/^[1-9]\d{5}$/.test(p.pin)) errors.push(`${who}: enter the 6-digit PIN code`);
  }
  if (safe(settings.businessName).length < 3 || safe(doc.party?.name ?? '').length < 3) errors.push('Names need at least 3 letters');
  if (doc.lines.some((l) => !/^(?!0+$)(\d{4}|\d{6}|\d{8})$/.test(l.hsn))) errors.push('Every design needs an HSN of 4, 6 or 8 digits');
  if (!doc.pos) errors.push('The customer has no state');
  if (transport) errors.push(...transportErrors(transport, doc.day));
  if (errors.length > 0) return { errors };

  const party = doc.party!;
  const phone = (s: string | undefined) => (/^\d{6,12}$/.test(s ?? '') ? { Ph: s } : {});
  const total = (pick: (l: GstDoc['lines'][number]) => number) => inRupees(doc.lines.reduce((a, l) => a + pick(l), 0));
  const json = {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: 'INV', No: doc.no, Dt: govDate(doc.day, '/') },
    SellerDtls: {
      Gstin: settings.gstin, LglNm: safe(settings.businessName).slice(0, 100), Addr1: safe(seller.address).slice(0, 100),
      Loc: safe(seller.city).slice(0, 50), Pin: Number(seller.pin), Stcd: settings.gstin.slice(0, 2), ...phone(settings.phone),
    },
    BuyerDtls: {
      Gstin: party.gstin, LglNm: safe(party.name).slice(0, 100), Pos: doc.pos, Addr1: safe(buyer.address).slice(0, 100),
      Loc: safe(buyer.city).slice(0, 100), Pin: Number(buyer.pin), Stcd: party.gstin!.slice(0, 2), ...phone(party.mobile),
    },
    // Prices are after every discount and without GST, so there is no separate discount to show.
    ItemList: doc.lines.map((l, i) => ({
      SlNo: String(i + 1), ...(safe(l.description).length >= 3 ? { PrdDesc: safe(l.description).slice(0, 300) } : {}), IsServc: 'N', HsnCd: l.hsn,
      Qty: l.qty, Unit: l.uqc, UnitPrice: Math.round((l.taxable * 10) / l.qty) / 1000, TotAmt: inRupees(l.taxable), Discount: 0,
      AssAmt: inRupees(l.taxable), GstRt: l.rate, IgstAmt: inRupees(l.igst), CgstAmt: inRupees(l.cgst), SgstAmt: inRupees(l.sgst),
      TotItemVal: inRupees(l.taxable + l.igst + l.cgst + l.sgst),
    })),
    ValDtls: {
      AssVal: total((l) => l.taxable), CgstVal: total((l) => l.cgst), SgstVal: total((l) => l.sgst), IgstVal: total((l) => l.igst),
      RndOffAmt: inRupees(bill.roundOff), TotInvVal: inRupees(bill.total),
    },
    ...(transport ? { EwbDtls: ewb(transport) } : {}),
  };
  return { errors: [], json };
}
