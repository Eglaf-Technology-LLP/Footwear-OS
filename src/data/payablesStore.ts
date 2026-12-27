import type { Voucher } from '../domain/ledger';
import { formatINR, type Paise } from '../domain/money';
import { nowIso, uid } from '../lib/util';
import { karigarMoney, partyBooks, receiptOfPurchase } from './karigarStore';
import { books, checkPay, commitModule, payFields, payText, requireSenior, sideBalance, type Pay } from './moneyRules';
import { createModuleStore } from './moduleStore';
import { openBills, planPurchaseReturn, type DebitNote, type ReturnPlan, type VendorTerms } from './payables';
import { freeByBatch } from './online';
import { useOnline } from './onlineStore';
import { useData } from './store';
import type { Batch } from './types';

interface PayablesState {
  terms: Record<string, VendorTerms>;
  notes: DebitNote[];
  /** Live only: the accounts of vendors since the start, and the karigar's wage for a pair of his lots. */
  live?: { books: Voucher[]; corrections: ReadonlySet<string>; wages: Record<string, Paise> };
}

export const usePayables = createModuleStore<PayablesState>('payables', () => ({ terms: {}, notes: [] }));

function vendor(id: string) {
  const p = useData.getState().parties.find((x) => x.id === id);
  if (!p) throw new Error('Choose the vendor');
  return p;
}

export function saveTerms(partyId: string, terms: VendorTerms, creditDays: number, staffId: string): void {
  requireSenior(staffId, 'change payment terms');
  const p = vendor(partyId);
  if (!Number.isInteger(creditDays) || creditDays < 0 || creditDays > 365) throw new Error('Credit days must be 0 to 365');
  if (p.creditDays !== creditDays) useData.getState().saveParty({ ...p, creditDays }, staffId);
  commitModule(usePayables, { terms: { ...usePayables.getState().terms, [partyId]: terms } });
}

export interface PayVendorInput {
  partyId: string;
  amount: Paise;
  pay: Pay;
  /** One bill, or the oldest first when missing. */
  billKey?: string;
  /** Paying before the goods come. */
  asAdvance: boolean;
  staffId: string;
}

export function payVendor(input: PayVendorInput): void {
  requireSenior(input.staffId, 'pay a vendor');
  const p = vendor(input.partyId);
  const vouchers = books();
  const owed = Math.max(0, -sideBalance(vouchers, 'creditors', p.id));
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('Enter an amount');
  if (p.kind === 'karigar') {
    const { advance } = karigarMoney(p.id, vouchers);
    if (input.asAdvance) throw new Error('Give a karigar an advance from the Karigar page');
    if (advance > 0 && input.amount > owed - advance) {
      throw new Error(`${p.name} already has ${formatINR(advance)} of advance. Settle on the Karigar page, so that it is cut first.`);
    }
  }
  const bill = input.billKey ? openBills(partyBooks(vouchers), 'creditors', p.id).bills.find((b) => b.key === input.billKey) : undefined;
  if (input.billKey && !bill) throw new Error('This bill is not open any more');
  if (bill && input.amount > bill.left) throw new Error(`Only ${formatINR(bill.left)} is left on this bill`);
  if (!input.asAdvance && input.amount > owed) throw new Error(`We owe ${p.name} only ${formatINR(owed)}. Tick "advance" to pay more.`);
  checkPay(input.pay, 'out', input.amount);
  useData.getState().recordMoney({
    direction: 'out', ...payFields(input.pay), amount: input.amount, account: 'creditors', partyId: p.id, staffId: input.staffId,
    text: `${input.amount > owed ? 'Advance' : 'Paid'} to ${p.name}${bill ? ` for ${bill.text}` : ''} (${payText(input.pay)})`,
    ...(input.billKey ? { refId: input.billKey } : {}),
  });
}

/** The vendor gives money back, for example after a return on a bill that was already paid. */
export function receiveFromVendor(partyId: string, amount: Paise, pay: Pay, staffId: string): void {
  requireSenior(staffId, 'take money back from a vendor');
  const p = vendor(partyId);
  const theyOwe = Math.max(0, sideBalance(books(), 'creditors', p.id));
  if (amount > theyOwe) throw new Error(`${p.name} owes us only ${formatINR(theyOwe)}`);
  checkPay(pay, 'in', amount);
  useData.getState().recordMoney({ direction: 'in', ...payFields(pay), amount, account: 'creditors', partyId: p.id, staffId, text: `Money back from ${p.name} (${payText(pay)})` });
}

export interface PurchaseReturnInput {
  purchaseId: string;
  lines: { batchId: string; qty: number }[];
  reason: string;
  staffId: string;
}

export function previewReturn(purchaseId: string, lines: PurchaseReturnInput['lines']): ReturnPlan {
  const s = useData.getState();
  const purchase = s.purchases.find((p) => p.id === purchaseId);
  if (!purchase) throw new Error('Choose the lot');
  const made = receiptOfPurchase(purchaseId);
  const lot = s.batches.filter((b) => b.lotNo === purchase.lotNo);
  const wages = usePayables.getState().live?.wages;
  const wageOf = wages
    ? lot.some((b) => b.id in wages) ? (b: Batch): Paise => wages[b.id] ?? b.landedCost : undefined
    : made
    ? (b: Batch): Paise => {
        const v = s.variants.find((x) => x.id === b.variantId);
        const line = made.job.lines.find((l) => l.designId === v?.designId && l.size.toLowerCase() === v.size.toLowerCase() && l.colour.toLowerCase() === v.colour.toLowerCase());
        return Math.min(b.landedCost, line?.rate ?? b.landedCost);
      }
    : undefined;
  return planPurchaseReturn({
    purchase, lines, lot, stock: freeByBatch(s.movements, useOnline.getState().orders, s.settings.locationId, Date.now()),
    earlier: usePayables.getState().notes, ...(wageOf ? { wageOf } : {}),
  });
}

export function returnToVendor(input: PurchaseReturnInput): DebitNote {
  requireSenior(input.staffId, 'send pairs back');
  const reason = input.reason.trim();
  if (reason.length < 3) throw new Error('Give a reason for the return');
  const plan = previewReturn(input.purchaseId, input.lines);
  const s = useData.getState();
  const purchase = s.purchases.find((p) => p.id === input.purchaseId)!;
  const p = vendor(purchase.vendorId!);
  const notes = usePayables.getState().notes;
  const note: DebitNote = {
    id: uid(), no: `DN-${String(notes.length + 1).padStart(4, '0')}`, at: nowIso(), by: input.staffId, vendorId: p.id, purchaseId: purchase.id, lotNo: purchase.lotNo,
    lines: plan.lines, goods: plan.goods, gst: plan.gst, total: plan.total, lost: plan.lost, reason,
  };
  const text = `Debit note ${note.no} to ${p.name}, lot ${purchase.lotNo}: ${reason}`;
  s.addMovements(plan.lines.map((l) => ({ batchId: l.batchId, qty: -l.qty, reason: 'purchase_return' as const, refId: note.id, locationId: s.settings.locationId })), text, input.staffId);
  s.postVoucher({ kind: 'journal', text, refId: purchase.id, staffId: input.staffId, lines: plan.voucher });
  commitModule(usePayables, { notes: [note, ...notes] });
  return note;
}

/** Freight, packing and other charges of a lot, paid to whoever did the work. */
export function payCharges(input: { billKey: string; amount: Paise; pay: Pay; paidTo: string; staffId: string }): void {
  requireSenior(input.staffId, 'pay charges');
  const bill = openBills(books(), 'charges_payable', undefined).bills.find((b) => b.key === input.billKey);
  if (!bill) throw new Error('This charge is not open any more');
  if (input.amount > bill.left) throw new Error(`Only ${formatINR(bill.left)} is left to pay`);
  if (input.paidTo.trim().length < 2) throw new Error('Enter who is paid');
  checkPay(input.pay, 'out', input.amount);
  // No party on the line: the charge was not booked against one, so a transporter's balance must not move.
  useData.getState().recordMoney({
    direction: 'out', ...payFields(input.pay), amount: input.amount, account: 'charges_payable', refId: bill.key, staffId: input.staffId,
    text: `Freight and packing of ${bill.text} paid to ${input.paidTo.trim()} (${payText(input.pay)})`,
  });
}
