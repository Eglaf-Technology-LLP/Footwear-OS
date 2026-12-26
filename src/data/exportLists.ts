import { ACCOUNTS } from '../domain/ledger';
import { allVouchers } from './books';
import { designFinder } from './gst';
import { stockByBatch } from './selectors';
import { namesOf } from './reports';
import type { DataState } from './store';

type Rows = (string | number)[][];

const rs = (p: number | undefined) => (p ?? 0) / 100;
const when = (iso: string | undefined) => (iso ? new Date(iso).toLocaleString('sv-SE').slice(0, 16) : '');

/** Each main list as rows for a spreadsheet, money in rupees. PINs are never in them. */
export function exportLists(d: DataState): { id: string; label: string; rows: () => Rows }[] {
  const names = namesOf(d);
  const party = (id: string | undefined) => d.parties.find((p) => p.id === id)?.name ?? '';
  const designOf = designFinder(d);
  const variants = new Map(d.variants.map((v) => [v.id, v]));
  const item = (variantId: string) => {
    const design = designOf(variantId);
    const v = variants.get(variantId);
    return [design?.designNo ?? '', design?.name ?? '', v?.size ?? '', v?.colour ?? ''];
  };
  return [
    { id: 'bills', label: 'Bills', rows: () => [
      ['Bill', 'Date', 'Status', 'Store', 'Made by', 'Customer', 'Mobile', 'Taxable', 'CGST', 'SGST', 'IGST', 'Round off', 'Total', 'Discount', 'Paid by', 'Cancel reason'],
      ...d.bills.map((b) => [b.billNo, when(b.billedAt), b.status, names.location(b.locationId ?? d.settings.locationId), names.staff(b.createdBy), party(b.customerId), b.customerMobile ?? '', rs(b.taxable), rs(b.cgst), rs(b.sgst), rs(b.igst), rs(b.roundOff), rs(b.total), rs(b.lineDiscount + b.billDiscount), b.payments.map((p) => `${p.mode} ${rs(p.amount)}`).join(' + '), b.cancelReason ?? '']),
    ] },
    { id: 'bill-items', label: 'Items sold', rows: () => [
      ['Bill', 'Date', 'Status', 'Design', 'Name', 'Size', 'Colour', 'Pairs', 'List price', 'Sold at', 'GST %', 'Taxable', 'GST', 'Total', 'Cost per pair', 'Salesperson'],
      ...d.bills.flatMap((b) => b.lines.map((l) => [b.billNo, when(b.billedAt), b.status, ...item(l.variantId), l.qty, rs(l.listPrice), rs(l.unitPrice), l.rate, rs(l.taxable), rs(l.tax), rs(l.gross), rs(l.landedCost), names.staff(l.salespersonId)])),
    ] },
    { id: 'returns', label: 'Returns', rows: () => [
      ['Return', 'Date', 'Bill', 'Design', 'Name', 'Size', 'Colour', 'Pairs', 'Damaged', 'Amount', 'Given as', 'Reason', 'Taken by'],
      ...d.salesReturns.flatMap((r) => r.lines.map((l) => [r.returnNo, when(r.at), r.billNo, ...item(l.variantId), l.qty, l.damaged ? 'yes' : 'no', rs(l.gross), r.settle, r.reason, names.staff(r.createdBy)])),
    ] },
    { id: 'stock', label: 'Stock', rows: () => [
      ['Store', 'Design', 'Name', 'Size', 'Colour', 'Lot', 'Received', 'Vendor', 'Pairs', 'Cost per pair', 'Floor price', 'MRP', 'Selling price'],
      ...d.locations.flatMap((loc) => {
        const stock = stockByBatch(d.movements, loc.id);
        return d.batches.filter((b) => stock.get(b.id)).map((b) => [loc.name, ...item(b.variantId), b.lotNo, when(b.receivedAt).slice(0, 10), b.vendor, stock.get(b.id)!, rs(b.landedCost), rs(b.floorPrice), rs(b.mrp), rs(variants.get(b.variantId)?.listPrice)]);
      }),
    ] },
    { id: 'parties', label: 'Customers and parties', rows: () => {
      const owed = new Map<string, number>();
      for (const v of allVouchers(d)) for (const l of v.lines) if (l.partyId) owed.set(l.partyId, (owed.get(l.partyId) ?? 0) + l.amount);
      return [
        ['Name', 'Kind', 'Mobile', 'GSTIN', 'Address', 'State code', 'Credit limit', 'Credit days', 'Balance (minus: we owe)'],
        ...d.parties.map((p) => [p.name, p.kind, p.mobile ?? '', p.gstin ?? '', p.address ?? '', p.stateCode ?? '', rs(p.creditLimit), p.creditDays ?? '', rs(owed.get(p.id))]),
      ];
    } },
    { id: 'purchases', label: 'Lots received', rows: () => [
      ['Lot', 'Received', 'Kind', 'Vendor', 'Vendor bill', 'Pairs', 'Cost of goods', 'Freight', 'Packing', 'Other', 'GST'],
      ...d.purchases.map((p) => {
        const own = d.batches.filter((b) => b.lotNo === p.lotNo);
        return [p.lotNo, p.receivedOn, p.kind, party(p.vendorId), p.vendorBillNo ?? '', own.reduce((a, b) => a + b.qtyReceived, 0), rs(own.reduce((a, b) => a + b.qtyReceived * b.landedCost, 0)), rs(p.freight), rs(p.packing), rs(p.otherCharges), rs(p.gst)];
      }),
    ] },
    { id: 'accounts', label: 'Accounts entries', rows: () => [
      ['Date', 'Kind', 'What', 'Account', 'Party', 'Debit', 'Credit', 'By'],
      ...allVouchers(d).flatMap((v) => v.lines.map((l) => [when(v.at), v.kind, v.text, ACCOUNTS[l.account].name, party(l.partyId), rs(Math.max(0, l.amount)), rs(Math.max(0, -l.amount)), v.staffId ? names.staff(v.staffId) : ''])),
    ] },
    { id: 'staff', label: 'Staff', rows: () => [
      ['Name', 'Role', 'Mobile', 'Discount limit %', 'Working'],
      ...d.staff.map((s) => [s.name, s.role, s.mobile ?? '', s.maxDiscountPercent, s.inactive ? 'left' : 'yes']),
    ] },
  ];
}
