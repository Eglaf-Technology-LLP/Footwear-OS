import type { Paise } from './money';

/**
 * Double-entry books. A voucher's lines add up to zero: debit is positive, credit is negative.
 * Bills, purchases, returns, counts and shift closes are turned into vouchers when the books are
 * read (src/data/books.ts); only money and journal entries are stored as vouchers.
 */
export const ACCOUNTS = {
  cash: { name: 'Cash', type: 'asset' },
  bank: { name: 'Bank, UPI and card', type: 'asset' },
  debtors: { name: 'Customers owe us', type: 'asset' },
  stock: { name: 'Stock at cost', type: 'asset' },
  gst_input: { name: 'GST paid on purchases', type: 'asset' },
  staff_advance: { name: 'Staff advances', type: 'asset' },
  karigar_advance: { name: 'Karigar advances and material', type: 'asset' },
  creditors: { name: 'We owe vendors', type: 'liability' },
  charges_payable: { name: 'Freight and packing to pay', type: 'liability' },
  customer_advance: { name: 'Customer advances', type: 'liability' },
  credit_notes: { name: 'Credit notes to honour', type: 'liability' },
  gst_output: { name: 'GST collected on sales', type: 'liability' },
  capital: { name: 'Owner capital and drawings', type: 'liability' },
  sales: { name: 'Sales', type: 'income' },
  other_income: { name: 'Other income', type: 'income' },
  round_off: { name: 'Round off', type: 'income' },
  cogs: { name: 'Cost of pairs sold', type: 'expense' },
  stock_loss: { name: 'Stock missing or damaged', type: 'expense' },
  cash_difference: { name: 'Cash short or excess', type: 'expense' },
  counter_cash: { name: 'Counter cash in and out, not sorted', type: 'expense' },
  loyalty: { name: 'Loyalty points used', type: 'expense' },
  commission: { name: 'Broker commission', type: 'expense' },
  salary: { name: 'Salary and incentive', type: 'expense' },
  rent: { name: 'Rent', type: 'expense' },
  electricity: { name: 'Electricity', type: 'expense' },
  transport: { name: 'Transport', type: 'expense' },
  other_expense: { name: 'Other expenses', type: 'expense' },
} as const satisfies Record<string, { name: string; type: 'asset' | 'liability' | 'income' | 'expense' }>;

export type AccountId = keyof typeof ACCOUNTS;

export interface VoucherLine {
  account: AccountId;
  /** Debit positive, credit negative. */
  amount: Paise;
  partyId?: string;
}

export interface Voucher {
  id: string;
  at: string;
  kind: 'sale' | 'return' | 'purchase' | 'receipt' | 'payment' | 'expense' | 'journal' | 'stock' | 'shift';
  text: string;
  lines: VoucherLine[];
  refId?: string;
  staffId?: string;
}

export function assertBalanced(v: Pick<Voucher, 'lines' | 'text'>): void {
  const sum = v.lines.reduce((a, l) => a + l.amount, 0);
  if (v.lines.some((l) => !Number.isSafeInteger(l.amount))) throw new Error(`${v.text}: amounts must be whole paise`);
  if (sum !== 0) throw new Error(`${v.text}: debit and credit differ by ${sum} paise`);
}

export function accountTotals(vouchers: readonly Voucher[]): Map<AccountId, Paise> {
  const map = new Map<AccountId, Paise>();
  for (const v of vouchers) for (const l of v.lines) map.set(l.account, (map.get(l.account) ?? 0) + l.amount);
  return map;
}

/** Positive: the party owes us. Negative: we owe the party. */
export function partyBalance(vouchers: readonly Voucher[], partyId: string): Paise {
  let sum = 0;
  for (const v of vouchers) for (const l of v.lines) if (l.partyId === partyId) sum += l.amount;
  return sum;
}
