import { expect, it } from 'vitest';
import { accountTotals } from '../domain/ledger';
import { balanceSheet, profitAndLoss, reverseEntry, saveEntry } from './accounts';
import { DATA_KEY, checkBackup, checksum } from './backup';
import { allVouchers } from './books';
import { gstMonth } from './gst';
import { giveJob, receiveJob } from './karigarStore';
import { resetModuleStores } from './moduleStore';
import { acceptOrder, billOrder, placeOrder, publishAll } from './onlineStore';
import { bookOrder, deliverOrder, receiveOrderPairs } from './ordersStore';
import { addDays, openBills } from './payables';
import { payVendor, returnToVendor } from './payablesStore';
import { monthPeriod } from './period';
import { localDay } from './purchase';
import { stockByBatch } from './selectors';
import { useData } from './store';
import { recordAdvance } from './teamStore';
import { sellForTest } from './testShop';
import { inTransitValue, useTransfers } from './transfersStore';
import { packTyped, EMPTY_PACKING } from './wholesale';
import { useWholesale } from './wholesaleStore';

const d = () => useData.getState();
const today = localDay();
const month = today.slice(0, 7);

/** Every module adds to the same stock and the same books, so all of them must agree after every step. */
function agree(step: string) {
  const books = allVouchers(d());
  for (const v of books) expect(v.lines.reduce((a, l) => a + l.amount, 0), `${step}: ${v.text}`).toBe(0);
  const stock = stockByBatch(d().movements);
  const pairs = d().batches.reduce((a, b) => a + (stock.get(b.id) ?? 0) * b.landedCost, 0);
  expect(accountTotals(books).get('stock'), step).toBe(pairs + inTransitValue(useTransfers.getState().transfers, d().batches));
  const sheet = balanceSheet(books, monthPeriod(month));
  expect(sheet.totalAssets, step).toBe(sheet.totalLiabilities);
}

it('one day with every module: stock, books, GST and backup agree', () => {
  d().resetDemo();
  resetModuleStores();
  d().openShift('st-priya', 1_000_000);

  const bill = sellForTest({ batchId: 'b-WM-101-8-L1' });
  agree('counter bill');
  d().saveReturn({ billId: bill.id, lines: [{ billLine: 0, qty: 1, damaged: true }], reason: 'Defect', settle: 'credit_note', staffId: 'st-priya' });
  agree('return of a damaged pair');

  const t = useTransfers.getState();
  const transfer = t.request({ from: 'loc-main', to: 'loc-godown', note: '', lines: [{ variantId: 'v-SD-501-6', qty: 2 }] }, 'st-priya');
  t.setPicked(transfer.id, { count: { 'v-SD-501-6': 2 }, scans: {} });
  t.dispatch(transfer.id, '', 'st-owner');
  agree('pairs on the way');
  t.setPicked(transfer.id, { count: { 'v-SD-501-6': 1 }, scans: {} });
  t.receive(transfer.id, 'loc-godown', 'missing', 'st-owner');
  t.writeOff(transfer.id, 'Carton was open', 'st-owner');
  agree('a pair lost on the way');
  const loss = d().vouchers.find((v) => v.refId === transfer.id)!;
  expect(() => reverseEntry(loss.id, 'Try it here', 'st-owner')).toThrow(/page it came from/);

  const w = useWholesale.getState();
  const so = w.createOrder({ partyId: 'r-royal', dueOn: '', note: '', brokerId: 'b-dalal', brokerBps: 200, lines: [{ variantId: 'v-SD-501-8', qty: 3, rate: 40_000 }] }, 'st-owner');
  w.setPacking(so.id, packTyped(EMPTY_PACKING, 0, 'v-SD-501-8', 3, d().batches));
  const invoice = w.dispatch({ orderId: so.id, place: 'loc-main', cash: 0, upi: 50_000, upiRef: '', transport: { freight: 0, freightBy: 'party' } }, 'st-owner');
  agree('wholesale on udhaar with commission');

  publishAll('st-owner');
  const placed = placeOrder({
    cart: [{ variantId: 'v-KD-601-1', qty: 1, seen: 59_900 }], name: 'Neha Shah', mobile: '9822200009', method: 'store', address: '', note: '', consent: false,
  });
  if (!('order' in placed)) throw new Error(placed.problems.join());
  acceptOrder(placed.order.id, 'st-priya');
  billOrder({ id: placed.order.id, mode: 'upi', staffId: 'st-priya' });
  agree('online order');

  const o = bookOrder({
    customer: { mobile: '9822200001', name: 'Meena Shah' }, occasion: 'Wedding', functionDate: addDays(today, 20), readyBy: addDays(today, 15), note: '',
    items: [{ person: 'Rohan', size: '9', designId: 'd-WM-101', colour: 'Maroon', details: '', price: 320_000 }], advance: 100_000, pay: { how: 'cash' }, staffId: 'st-priya',
  });
  agree('wedding order advance');
  receiveOrderPairs({ orderId: o.id, vendorId: 'vn-1', costs: { [o.items[0]!.id]: 150_000 }, gst: 0, staffId: 'st-manager' });
  deliverOrder({ orderId: o.id, extra: 0, payments: [{ mode: 'cash', amount: 220_000 }], staffId: 'st-priya' });
  agree('wedding order delivered');

  const karigar = d().parties.find((p) => p.kind === 'karigar')!;
  const job = giveJob({
    karigarId: karigar.id, dueOn: today, material: [], advance: 20_000, pay: { how: 'cash' }, staffId: 'st-manager',
    lines: [{ designId: 'd-WM-101', colour: 'Maroon', size: '8', qty: 2, rate: 50_000 }],
  });
  receiveJob(
    { jobId: job.id, lines: [{ lineId: job.lines[0]!.id, good: 2, rejected: 0 }], material: [], prices: { list: 320_000, mrp: 320_000, floor: 250_000 }, chargeRejected: false, cutAdvance: 20_000 },
    'st-manager',
  );
  agree('karigar lot');
  const lot = d().purchases.find((p) => p.vendorId === karigar.id && p.vendorBillNo === `Job ${job.no}`)!;
  returnToVendor({ purchaseId: lot.id, lines: [{ batchId: d().batches.find((b) => b.lotNo === lot.lotNo)!.id, qty: 1 }], reason: 'Loose sole', staffId: 'st-owner' });
  agree('pair sent back to the karigar');
  const owed = openBills(allVouchers(d()), 'creditors', karigar.id).bills.reduce((a, b) => a + b.left, 0);
  if (owed > 0) payVendor({ partyId: karigar.id, amount: owed, pay: { how: 'upi' }, asAdvance: false, staffId: 'st-owner' });
  recordAdvance({ staffId: 'st-priya', amount: 50_000, direction: 'out', from: 'drawer' }, 'st-owner');
  const rent = saveEntry({ kind: 'rent', mode: 'bank', amount: 1_000_000, note: '' }, 'st-owner');
  agree('payments and rent');
  reverseEntry(rent.id, 'Typed twice', 'st-owner');
  d().cancelBill(invoice.id, 'Retailer refused', 'st-owner');
  useWholesale.getState().syncCommission('st-owner');
  agree('invoice cancelled');

  // GST of the month from the documents = GST in the books.
  const g = gstMonth(d(), month);
  expect(g.output.cgst + g.output.sgst + g.output.igst).toBe(-(accountTotals(allVouchers(d())).get('gst_output') ?? 0));
  expect(profitAndLoss(allVouchers(d()), monthPeriod(month)).expenses.find((e) => e.account === 'rent' || e.account === 'commission')).toBeUndefined();

  // The shop as it is now makes a backup that can be restored.
  const { settings, staff, designs, variants, batches, movements, purchases, bills, shifts, cashMovements, audit, parties, locations, salesReturns, creditNotes, vouchers, stockCounts, lotCorrections, billSeq, returnSeq } = d();
  const state = { settings, staff, designs, variants, batches, movements, purchases, bills, shifts, cashMovements, audit, parties, locations, salesReturns, creditNotes, vouchers, stockCounts, lotCorrections, billSeq, returnSeq };
  const createdAt = new Date().toISOString();
  const data = { [DATA_KEY]: JSON.stringify({ state, version: 3 }) };
  expect(checkBackup(JSON.stringify({ app: 'footwear-os', version: 1, createdAt, checksum: checksum(data, createdAt), data }), 3)).toMatchObject({ ok: true });
});
