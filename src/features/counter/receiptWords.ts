import type { LangId } from '../../lang/say';
import type { PaymentMode } from '../../data/types';

/* The bill in the language of the customer. Names of goods, numbers and GST words stay as they are; TAX INVOICE stays on the paper in every language. */

export interface ReceiptWords {
  phone: string; invoice: string; supply: string; customer: string; cancelled: string; size: string; save: (list: string, off: string) => string; discount: string; taxable: string; round: string; total: string;
  paid: string; served: string; note: string; tax: string; exchange: string; bill: string; items: (n: number, total: string) => string; deliver: string; collect: string; charge: string; by: string;
  voucher: string; modes: Record<PaymentMode, string>;
}

export const RECEIPT_WORDS: Record<LangId, ReceiptWords> = {
  en: {
    phone: 'Ph', invoice: 'TAX INVOICE', supply: 'BILL OF SUPPLY', customer: 'Customer', cancelled: 'CANCELLED', size: 'Size', save: (l, o) => `MRP/list ${l}, you save ${o}`, discount: 'Bill discount',
    taxable: 'Taxable', round: 'Round off', total: 'TOTAL', paid: 'Paid', served: 'Served by', note: 'Note', tax: 'Prices include GST. ', exchange: 'Size exchange within 7 days with this bill and the tag. Thank you!',
    bill: 'Bill', items: (n, t) => `${n} item(s), total ${t}`, deliver: 'Home delivery', collect: 'To collect at the door', charge: 'Delivery charge', by: 'By',
    voucher: 'Gift voucher', modes: { cash: 'Cash', upi: 'UPI', card: 'Card', credit: 'Udhaar', credit_note: 'Credit note', advance: 'Advance', loyalty: 'Points' },
  },
  hi: {
    phone: 'फ़ोन', invoice: 'कर बिल (TAX INVOICE)', supply: 'बिल (BILL OF SUPPLY)', customer: 'ग्राहक', cancelled: 'रद्द', size: 'साइज़', save: (l, o) => `MRP/सूची ${l}, आपकी बचत ${o}`, discount: 'बिल पर छूट',
    taxable: 'कर योग्य', round: 'राउंड ऑफ़', total: 'कुल', paid: 'भुगतान', served: 'सेवा', note: 'नोट', tax: 'दाम में GST शामिल है। ', exchange: '7 दिन के अंदर इस बिल और टैग के साथ साइज़ बदल सकते हैं। धन्यवाद!',
    bill: 'बिल', items: (n, t) => `${n} नग, कुल ${t}`, deliver: 'होम डिलीवरी', collect: 'डिलीवरी पर लेना है', charge: 'डिलीवरी शुल्क', by: 'तारीख़',
    voucher: 'गिफ़्ट वाउचर', modes: { cash: 'नकद', upi: 'UPI', card: 'कार्ड', credit: 'उधार', credit_note: 'क्रेडिट नोट', advance: 'एडवांस', loyalty: 'पॉइंट' },
  },
  gu: {
    phone: 'ફોન', invoice: 'કર બિલ (TAX INVOICE)', supply: 'બિલ (BILL OF SUPPLY)', customer: 'ગ્રાહક', cancelled: 'રદ', size: 'સાઇઝ', save: (l, o) => `MRP/યાદી ${l}, તમારી બચત ${o}`, discount: 'બિલ પર છૂટ',
    taxable: 'કરપાત્ર', round: 'રાઉન્ડ ઑફ', total: 'કુલ', paid: 'ચુકવણી', served: 'સેવા', note: 'નોંધ', tax: 'ભાવમાં GST સામેલ છે. ', exchange: '7 દિવસની અંદર આ બિલ અને ટૅગ સાથે સાઇઝ બદલી શકાશે. આભાર!',
    bill: 'બિલ', items: (n, t) => `${n} નંગ, કુલ ${t}`, deliver: 'હોમ ડિલિવરી', collect: 'ડિલિવરી વખતે લેવાના', charge: 'ડિલિવરી ચાર્જ', by: 'તારીખ',
    voucher: 'ગિફ્ટ વાઉચર', modes: { cash: 'રોકડ', upi: 'UPI', card: 'કાર્ડ', credit: 'ઉધાર', credit_note: 'ક્રેડિટ નોટ', advance: 'ઍડવાન્સ', loyalty: 'પૉઇન્ટ' },
  },
};
