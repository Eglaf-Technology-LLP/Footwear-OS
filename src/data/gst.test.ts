import { beforeEach, describe, expect, it } from 'vitest';
import { gstinCheckOk, isGstin } from '../domain/gstin';
import { eInvoice, pinIn, transportErrors, type Transport } from './einvoice';
import { compositionQuarter, documentSeries, gstCsv, gstMonth, gstr1Json, setOff } from './gst';
import { localDay } from './purchase';
import { useData } from './store';
import { sellForTest } from './testShop';

const s = () => useData.getState();
const month = localDay().slice(0, 7);
const g = () => gstMonth(s(), month);
const OWNER = 'st-owner';
const MOJDI = 'b-RM-201-8-L3'; // ₹899, 5%, HSN 6403
const POLISH = 'b-AC-901-Free-L9'; // ₹249, 18%, HSN 3405
const credit = (t: number) => [{ mode: 'credit' as const, amount: t }];

beforeEach(() => {
  s().resetDemo();
  s().openShift('st-priya', 100_000);
});

describe('GST month', () => {
  it('sorts bills into B2B, large B2C and small B2C, and every table agrees', () => {
    const local = sellForTest({ batchId: MOJDI, qty: 2, payments: credit, extra: { customerId: 'r-royal' } });
    const far = sellForTest({ batchId: POLISH, payments: credit, extra: { customerId: 'r-surat', interState: true } });
    s().saveParty({ kind: 'customer', name: 'Far Buyer', stateCode: '29' }, OWNER);
    const buyer = s().parties.at(-1)!.id;
    const large = sellForTest({ batchId: MOJDI, price: 100_001_00, extra: { customerId: buyer, interState: true } });
    const small = sellForTest({ batchId: MOJDI });
    const m = g();
    expect(m.b2b.map((x) => x.no)).toEqual([local.billNo, far.billNo]);
    expect(m.b2b.map((x) => x.pos)).toEqual(['27', '24']);
    expect(m.b2cl.map((x) => [x.no, x.pos])).toEqual([[large.billNo, '29']]);
    expect(m.b2cs).toEqual([expect.objectContaining({ pos: '27', rate: 5, taxable: small.taxable, cgst: small.cgst, sgst: small.sgst, igst: 0 })]);

    const all = [local, far, large, small];
    const sum = (pick: (b: typeof local) => number) => all.reduce((a, b) => a + pick(b), 0);
    expect(m.output).toEqual({ taxable: sum((b) => b.taxable), cgst: sum((b) => b.cgst), sgst: sum((b) => b.sgst), igst: sum((b) => b.igst) });
    const hsn = [...m.hsnB2b, ...m.hsnB2c];
    for (const key of ['taxable', 'cgst', 'sgst', 'igst'] as const) expect(hsn.reduce((a, r) => a + r[key], 0)).toBe(m.output[key]);
    expect(m.hsnB2b.map((r) => [r.hsn, r.uqc, r.qty])).toEqual([['3405', 'PCS', 1], ['6403', 'PRS', 2]]);
  });

  it('puts returns in the right credit note table and takes them off HSN and output', () => {
    const b2b = sellForTest({ batchId: MOJDI, qty: 2, payments: credit, extra: { customerId: 'r-royal' } });
    const walkIn = sellForTest({ batchId: MOJDI, qty: 2 });
    const back = (billId: string) => s().saveReturn({ billId, lines: [{ billLine: 0, qty: 1, damaged: false }], reason: 'Too tight', settle: 'credit_note', staffId: OWNER });
    const note = back(b2b.id).ret;
    back(walkIn.id);
    const m = g();
    expect(m.cdnr.map((x) => [x.no, x.value])).toEqual([[note.returnNo, note.total]]);
    expect(m.cdnur).toHaveLength(0);
    expect(m.b2b[0]!.rates[0]!.taxable).toBe(b2b.taxable); // the bill itself is not changed
    expect(m.b2cs[0]!.taxable).toBe(walkIn.taxable - s().salesReturns[0]!.taxable);
    expect(m.hsnB2b[0]!.qty).toBe(1);
    const json = gstr1Json(m, s().settings) as { cdnr: { ctin: string; nt: { nt_num: string; ntty: string }[] }[]; doc_issue: { doc_det: { doc_num: number; docs: { totnum: number }[] }[] } };
    expect(json.cdnr[0]).toMatchObject({ ctin: '27AAACR1234A1Z5', nt: [{ nt_num: note.returnNo, ntty: 'C' }] });
    expect(json.doc_issue.doc_det.map((x) => [x.doc_num, x.docs[0]!.totnum])).toEqual([[1, 2], [5, 2]]);
  });

  it('writes the JSON in rupees with the portal keys', () => {
    const bill = sellForTest({ batchId: MOJDI, payments: credit, extra: { customerId: 'r-royal' } });
    sellForTest({ batchId: POLISH });
    const json = gstr1Json(g(), s().settings);
    const [y, mm] = month.split('-');
    const day = localDay().split('-').reverse().join('-');
    // ₹899 with 5% inside: 856.19 + 42.81
    expect(json).toMatchObject({
      gstin: '27ABCDE1234F1Z5', fp: `${mm}${y}`,
      b2b: [{ ctin: '27AAACR1234A1Z5', inv: [{ inum: bill.billNo, idt: day, val: 899, pos: '27', rchrg: 'N', inv_typ: 'R', itms: [{ num: 501, itm_det: { txval: 856.19, rt: 5, camt: 21.41, samt: 21.4, csamt: 0 } }] }] }],
      b2cs: [{ sply_ty: 'INTRA', typ: 'OE', pos: '27', rt: 18, txval: 211.02 }],
      hsn: { hsn_b2b: [{ num: 1, hsn_sc: '6403', uqc: 'PRS', qty: 1 }], hsn_b2c: [{ hsn_sc: '3405' }] },
    });
    expect(json).not.toHaveProperty('cdnr');
    expect(gstCsv(g()).b2b[1]).toEqual(expect.arrayContaining(['27AAACR1234A1Z5', '27-Maharashtra', 856.19]));
  });

  it('counts cancelled numbers and names missing ones', () => {
    const a = sellForTest({ batchId: MOJDI });
    sellForTest({ batchId: MOJDI });
    s().cancelBill(a.id, 'Mistake', OWNER);
    expect(g().series).toEqual([{ nature: 'invoice', from: a.billNo, to: a.billNo.replace(/1$/, '2'), total: 2, cancelled: [a.billNo] }]);
    expect(g().bills).toHaveLength(1);
    const { rows, missing } = documentSeries(['A/2627/0001', 'A/2627/0002', 'A/2627/0005', 'B/2627/0001'].map((no) => ({ no, cancelled: false })), 'invoice');
    expect(rows.map((r) => [r.from, r.total])).toEqual([['A/2627/0001', 2], ['A/2627/0005', 1], ['B/2627/0001', 1]]);
    expect(missing).toEqual(['A/2627/3 to 4']);
  });

  it('claims input GST as IGST from another state and warns without a GSTIN', () => {
    s().saveParty({ kind: 'vendor', name: 'Agra Shoes', gstin: '09AAACR1234A1Z5' }, OWNER);
    const vendor = s().parties.at(-1)!.id;
    const lot = (vendorId: string, gst: number) =>
      s().receivePurchase({ kind: 'purchase', vendorId, receivedOn: localDay(), freight: 0, packing: 0, otherCharges: 0, gst, lines: [{ designId: 'd-WM-101', size: '8', colour: 'Maroon', qty: 1, unitCost: 60_000, listPrice: 320_000, mrp: 320_000, floorPrice: 100_000 }] }, OWNER);
    lot(vendor, 3_000);
    lot('vn-1', 501);
    const m = g();
    expect(m.input).toEqual({ igst: 3_000, cgst: 0, sgst: 0 }); // the ₹5.01 without a GSTIN is not claimed
    expect(m.checks.join(' ')).toMatch(/₹5\.01 of GST paid is on purchases from vendors with no GSTIN/);
  });

  it('shows turnover for the whole quarter to a composition shop', () => {
    s().saveSettings({ composition: true }, OWNER);
    const bill = sellForTest({ batchId: MOJDI, qty: 2 });
    s().saveReturn({ billId: bill.id, lines: [{ billLine: 0, qty: 1, damaged: false }], reason: 'Too tight', settle: 'credit_note', staffId: OWNER });
    expect(bill.docType).toBe('bill_of_supply');
    expect(compositionQuarter(s(), month).turnover).toBe(89_900);
    expect(compositionQuarter(s(), '2026-08').quarter).toEqual({ from: '2026-07-01', to: '2026-09-30' });
    expect(g().bills).toHaveLength(0);
  });
});

describe('set-off', () => {
  it('uses IGST first and never pays SGST with CGST', () => {
    expect(setOff({ igst: 100, cgst: 50, sgst: 50 }, { igst: 160, cgst: 0, sgst: 50 })).toEqual({ cash: { igst: 0, cgst: 0, sgst: 0 }, left: { igst: 0, cgst: 0, sgst: 10 } });
    expect(setOff({ igst: 0, cgst: 100, sgst: 100 }, { igst: 0, cgst: 300, sgst: 0 })).toEqual({ cash: { igst: 0, cgst: 0, sgst: 100 }, left: { igst: 0, cgst: 200, sgst: 0 } });
    expect(setOff({ igst: 100, cgst: 10, sgst: 10 }, { igst: 0, cgst: 60, sgst: 30 })).toEqual({ cash: { igst: 30, cgst: 0, sgst: 0 }, left: { igst: 0, cgst: 0, sgst: 0 } });
  });
});

describe('e-invoice', () => {
  const place = { address: 'Shop 4, MG Road', city: 'Pune', pin: '411001' };
  const truck: Transport = { mode: '1', km: '120', vehicle: 'MH 12 AB 1234', docNo: '', docDay: '', name: 'City Roadways', gstin: '' };

  it('adds up and carries the transport', () => {
    const bill = sellForTest({ batchId: MOJDI, qty: 3, payments: credit, extra: { customerId: 'r-surat', interState: true } });
    const { errors, json } = eInvoice(bill, g().b2b[0]!, s().settings, place, { ...place, pin: '395003' }, truck);
    expect(errors).toEqual([]);
    const j = json as { ItemList: Record<string, number>[]; ValDtls: Record<string, number>; BuyerDtls: Record<string, unknown>; EwbDtls: unknown };
    expect(j.BuyerDtls).toMatchObject({ Gstin: '24AAACS1234B1Z3', Pos: '24', Stcd: '24', Pin: 395003 });
    const v = j.ValDtls;
    expect(v.AssVal! + v.IgstVal! + v.RndOffAmt!).toBeCloseTo(v.TotInvVal!, 2);
    expect(Math.abs(j.ItemList[0]!.UnitPrice! * 3 - j.ItemList[0]!.TotAmt!)).toBeLessThan(0.01);
    expect(j.EwbDtls).toEqual({ Distance: 120, TransMode: '1', TransName: 'City Roadways', VehNo: 'MH12AB1234', VehType: 'R' });
  });

  it('refuses a bill without what the portal needs', () => {
    const bill = sellForTest({ batchId: MOJDI });
    const { errors, json } = eInvoice(bill, g().bills[0]!, s().settings, { ...place, pin: '' }, place, { ...truck, vehicle: '', km: '9999' });
    expect(json).toBeUndefined();
    expect(errors.join(' ')).toMatch(/only for a customer with a GSTIN.*Shop: enter the 6-digit PIN.*distance.*vehicle number/);
    expect(transportErrors({ ...truck, mode: '2', docNo: '' }, '2026-12-01')).toHaveLength(1);
  });

  it('knows a PIN and a mistyped GSTIN', () => {
    expect(pinIn('Main Bazaar, Jaipur 302001')).toBe('302001');
    expect(pinIn('Call 9811100001')).toBe('');
    expect(isGstin('27AAPFU0939F1ZV') && gstinCheckOk('27AAPFU0939F1ZV')).toBe(true);
    expect(gstinCheckOk('27AAPFU0993F1ZV')).toBe(false);
  });
});
