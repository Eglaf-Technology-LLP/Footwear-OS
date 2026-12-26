import type { AccountId, Voucher, VoucherLine } from '../domain/ledger';
import { dayOf } from './period';
import type { Party } from './types';

/*
 * Tally import files, after "Sample XML" on help.tallysolutions.com: an Import Data envelope for
 * masters (All Masters) and one for vouchers. A debit is ISDEEMEDPOSITIVE Yes with a negative
 * amount, a credit is No with a positive one; dates are YYYYMMDD. REMOTEID lets Tally recognise a
 * voucher that is imported twice.
 */

/** Ledger name and Tally group. Stock sits under Current Assets: Tally's own stock group refuses vouchers. */
const TALLY: Record<AccountId, { name: string; group: string }> = {
  cash: { name: 'Cash', group: 'Cash-in-Hand' },
  bank: { name: 'Bank and UPI', group: 'Bank Accounts' },
  debtors: { name: 'Customers', group: 'Sundry Debtors' },
  stock: { name: 'Stock at cost', group: 'Current Assets' },
  gst_input: { name: 'GST Input', group: 'Duties & Taxes' },
  staff_advance: { name: 'Staff advances', group: 'Loans & Advances (Asset)' },
  karigar_advance: { name: 'Karigar advances', group: 'Loans & Advances (Asset)' },
  creditors: { name: 'Vendors', group: 'Sundry Creditors' },
  charges_payable: { name: 'Freight and packing payable', group: 'Current Liabilities' },
  customer_advance: { name: 'Customer advances', group: 'Current Liabilities' },
  credit_notes: { name: 'Credit notes to honour', group: 'Current Liabilities' },
  gst_output: { name: 'GST Output', group: 'Duties & Taxes' },
  capital: { name: 'Owner Capital', group: 'Capital Account' },
  sales: { name: 'Sales of footwear', group: 'Sales Accounts' },
  other_income: { name: 'Other income', group: 'Indirect Incomes' },
  round_off: { name: 'Round Off', group: 'Indirect Incomes' },
  cogs: { name: 'Cost of pairs sold', group: 'Direct Expenses' },
  stock_loss: { name: 'Stock missing or damaged', group: 'Direct Expenses' },
  cash_difference: { name: 'Cash short or excess', group: 'Indirect Expenses' },
  counter_cash: { name: 'Counter cash not sorted', group: 'Indirect Expenses' },
  loyalty: { name: 'Loyalty points', group: 'Indirect Expenses' },
  commission: { name: 'Broker commission', group: 'Indirect Expenses' },
  salary: { name: 'Salary', group: 'Indirect Expenses' },
  rent: { name: 'Rent', group: 'Indirect Expenses' },
  electricity: { name: 'Electricity', group: 'Indirect Expenses' },
  transport: { name: 'Transport', group: 'Indirect Expenses' },
  other_expense: { name: 'Other expenses', group: 'Indirect Expenses' },
};

/** A control character would make the whole file unreadable. */
const xml = (s: string) =>
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const rupees = (paise: number) => `${paise < 0 ? '-' : ''}${Math.floor(Math.abs(paise) / 100)}.${String(Math.abs(paise) % 100).padStart(2, '0')}`;

/** Tally ledger names must be unique, so two people of one name get their mobile or a number added. */
function partyNames(parties: readonly Party[]): Map<string, string> {
  const used = new Set(Object.values(TALLY).map((t) => t.name.toLowerCase()));
  const names = new Map<string, string>();
  for (const p of parties) {
    let name = p.name.trim();
    if (used.has(name.toLowerCase())) name = `${name} ${p.mobile ?? p.kind}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${p.name.trim()} (${n})`;
    used.add(name.toLowerCase());
    names.set(p.id, name);
  }
  return names;
}

/** Tally wants cash and bank only in its receipt, payment and contra vouchers. */
export function tallyVoucherType(v: Voucher): string {
  if (v.kind === 'sale') return 'Sales';
  if (v.kind === 'return') return 'Credit Note';
  const money = v.lines.filter((l) => l.account === 'cash' || l.account === 'bank');
  if (money.length === 0) return v.kind === 'purchase' && v.lines.some((l) => l.account === 'creditors') ? 'Purchase' : 'Journal';
  if (money.length === v.lines.length) return 'Contra';
  return money.reduce((a, l) => a + l.amount, 0) > 0 ? 'Receipt' : 'Payment';
}

const envelope = (report: string, messages: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
<HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
<BODY><IMPORTDATA>
<REQUESTDESC><REPORTNAME>${report}</REPORTNAME></REQUESTDESC>
<REQUESTDATA>
${messages.map((m) => `<TALLYMESSAGE xmlns:UDF="TallyUDF">${m}</TALLYMESSAGE>`).join('\n')}
</REQUESTDATA>
</IMPORTDATA></BODY>
</ENVELOPE>
`;

export interface TallyFiles {
  ledgers: string;
  vouchers: string;
  count: number;
}

export function tallyFiles(vouchers: readonly Voucher[], parties: readonly Party[]): TallyFiles {
  const names = partyNames(parties);
  const used = new Map<string, string>();
  const ledgerOf = (l: VoucherLine): string => {
    const own = TALLY[l.account];
    const party = l.partyId ? names.get(l.partyId) : undefined;
    // Only money owed is kept per person; one person can hold just one Tally ledger.
    if (party && (l.account === 'debtors' || l.account === 'creditors')) {
      if (!used.has(party)) used.set(party, own.group);
      return party;
    }
    used.set(own.name, own.group);
    return own.name;
  };

  const messages = vouchers.map((v) => {
    const entries = v.lines
      .map((l) => {
        const party = l.account === 'debtors' || l.account === 'creditors' ? '<ISPARTYLEDGER>Yes</ISPARTYLEDGER>' : '';
        return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xml(ledgerOf(l))}</LEDGERNAME><ISDEEMEDPOSITIVE>${l.amount > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>${party}<AMOUNT>${rupees(-l.amount)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
      })
      .join('');
    const type = tallyVoucherType(v);
    const billNo = v.kind === 'sale' ? /^Bill (\S+)/.exec(v.text)?.[1] : v.kind === 'return' ? /^Return (\S+)/.exec(v.text)?.[1] : undefined;
    return (
      `<VOUCHER REMOTEID="${xml(v.id)}" VCHTYPE="${type}" ACTION="Create"><DATE>${dayOf(v.at).replaceAll('-', '')}</DATE>` +
      `<VOUCHERTYPENAME>${type}</VOUCHERTYPENAME>${billNo ? `<VOUCHERNUMBER>${xml(billNo)}</VOUCHERNUMBER>` : ''}` +
      `<NARRATION>${xml(v.text)}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW><ISINVOICE>No</ISINVOICE>${entries}</VOUCHER>`
    );
  });
  const ledgers = [...used]
    .filter(([name]) => name !== 'Cash') // every Tally company has it
    .map(([name, group]) => `<LEDGER NAME="${xml(name)}" ACTION="Create"><NAME>${xml(name)}</NAME><PARENT>${xml(group)}</PARENT></LEDGER>`);
  return { ledgers: envelope('All Masters', ledgers), vouchers: envelope('Vouchers', messages), count: messages.length };
}
