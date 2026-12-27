import type { ExpenseInput } from '../../data/expenseBills';
import type { Heads } from '../../data/gst';
import type { Gstr3b } from '../../data/gstBooks';
import type { TwoBFile } from '../../data/gst2b';
import { uid } from '../../lib/util';
import { theEngine } from '../account';
import { onlyOnce, payOf, type OfficePay } from './money';

/* GST papers, expense bills and closed months on the live shop. All of it is the owner's work. */

/** pay: null when it is paid later. */
export async function saveExpenseBill(x: ExpenseInput & { firmId: string }, pay: OfficePay | null): Promise<string> {
  const { id } = await theEngine().post('expense bill', { ...x, pay }, (api, id, s) => api.call('save_expense_bill', {
    p: {
      id, business_id: s.business.id, firm_id: x.firmId, party_id: x.partyId, bill_no: x.billNo, bill_date: x.billDate, day: x.day, account: x.account, note: x.note, taxable: x.taxable,
      rate: x.rate, tax: x.tax, inter_state: x.interState, round_off: x.roundOff, claim: x.claim, reverse_charge: x.reverseCharge, pay: pay && payOf(pay),
    },
  }));
  return id;
}

export const cancelExpenseBill = (id: string, reason: string): Promise<void> =>
  onlyOnce(`cancel expense ${id}`, 'already reversed', { reason }, (api) => api.call('cancel_expense_bill', { p_bill: id, p_reason: reason }));

export const closeMonth = (month: string): Promise<void> => onlyOnce(`close ${month}`, 'already closed', {}, (api) => api.call('close_month', { p_month: `${month}-01` }));

export const reopenMonth = (month: string, reason: string): Promise<void> => theEngine().change((api) => api.call('reopen_month', { p_month: `${month}-01`, p_reason: reason }));

export const saveOpening = (firmId: string, month: string, h: Heads): Promise<void> =>
  theEngine().change((api) => api.call('save_gst_opening', { p: { firm_id: firmId, month: `${month}-01`, igst: h.igst, cgst: h.cgst, sgst: h.sgst } }));

export const keepReturn = (firmId: string, figures: Gstr3b): Promise<void> =>
  theEngine().change((api) => api.call('save_gst_return', { p: { firm_id: firmId, month: `${figures.month}-01`, figures } }));

export const save2b = (firmId: string, f: Omit<TwoBFile, 'id' | 'links' | 'saved_at'>): Promise<void> =>
  theEngine().change((api) => api.call('save_gstr_file', { p: { ...f, firm_id: firmId, month: `${f.month}-01` } }));

/** billId: null takes back what was said. */
export const link2b = (fileId: string, key: string, billId: string | null): Promise<void> =>
  theEngine().change((api) => api.call('link_gstr_line', { p_file: fileId, p_key: key, p_bill: billId }));

export const addFirm = (f: { name: string; gstin: string; composition: boolean; places: string[] }): Promise<void> => {
  const id = uid();
  return theEngine().change((api) => api.call('add_firm', { p: { id, legal_name: f.name, gstin: f.gstin, is_composition: f.composition, places: f.places } }));
};
