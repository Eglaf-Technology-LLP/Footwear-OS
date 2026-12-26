import type { Paise } from '../domain/money';
import type { ApprovalReason, StaffRole } from '../domain/pricing';
import type { PriceMode, RateSummary, TaxRule } from '../domain/gst';
import type { NoteCounts } from '../domain/shift';

export interface Settings {
  businessName: string;
  storeName: string;
  address: string;
  phone: string;
  gstin: string;
  /** GST invoice series of this counter device, e.g. S1C1. */
  seriesPrefix: string;
  /** 10 distinct letters for the secret price code on tags. */
  codeWord: string;
  priceMode: PriceMode;
  composition: boolean;
  upiVpa: string;
  taxClasses: Record<string, TaxRule>;
}

export interface Staff {
  id: string;
  name: string;
  role: StaffRole;
  /**
   * Prototype only: the demo keeps PINs in plain text so it can run with no server.
   * Production stores a salted hash (staff.pin_hash) and verifies it on the device.
   */
  pin: string;
  maxDiscountPercent: number;
  color: string;
}

export type ShoeStyle = 'mojdi' | 'juti' | 'kolhapuri' | 'sandal' | 'kids' | 'accessory';

export interface Design {
  id: string;
  designNo: string;
  name: string;
  category: string;
  occasion: string;
  style: ShoeStyle;
  colourHex: string;
  accentHex: string;
  taxClass: string;
  hsn: string;
  searchTerms: string;
  /** Phone photos, shrunk before saving. The first one is shown in the photo grid. */
  photos?: string[];
}

export interface Variant {
  id: string;
  designId: string;
  variantNo: number;
  size: string;
  colour: string;
  listPrice: Paise;
  mrp: Paise;
}

export interface Batch {
  id: string;
  variantId: string;
  lotNo: number;
  receivedAt: string;
  landedCost: Paise;
  mrp: Paise;
  floorPrice: Paise;
  qtyReceived: number;
  vendor: string;
}

export interface Vendor {
  id: string;
  kind: 'vendor' | 'karigar';
  name: string;
  mobile?: string;
  gstin?: string;
}

/** One delivery. Every pair in it carries its lot number on the tag. */
export interface Purchase {
  id: string;
  lotNo: number;
  kind: 'purchase' | 'opening';
  vendorId?: string;
  vendorBillNo?: string;
  /** Local calendar day the pairs arrived, YYYY-MM-DD. */
  receivedOn: string;
  freight: Paise;
  packing: Paise;
  otherCharges: Paise;
  createdBy?: string;
  createdAt: string;
}

export type MovementReason = 'opening' | 'purchase' | 'sale' | 'sale_return' | 'adjustment' | 'damage';

export interface StockMovement {
  id: string;
  batchId: string;
  qty: number;
  reason: MovementReason;
  refId?: string;
  at: string;
}

export type CountReason = 'not_found' | 'damaged' | 'found' | 'entry_mistake';

/** A finished count of some sizes, with what the system said at that moment. */
export interface StockCount {
  id: string;
  at: string;
  countedBy: string[];
  approvedBy: string;
  note?: string;
  lines: { variantId: string; expected: number; counted: number; value: Paise; reason?: CountReason }[];
}

/** A typing mistake put right in a saved lot, with the old and new values. */
export interface LotCorrection {
  id: string;
  lotNo: number;
  at: string;
  staffId: string;
  reason: string;
  changes: string[];
}

export type LineState = 'ok' | 'needs_approval' | 'pending' | 'rejected';

export interface LineApproval {
  reason: ApprovalReason;
  approver: 'manager' | 'owner';
  discountPercent: number;
  requestId?: string;
  approvedBy?: string;
}

export interface CartLine {
  key: string;
  variantId: string;
  batchId: string;
  qty: number;
  listPrice: Paise;
  mrp: Paise;
  floorPrice: Paise;
  landedCost: Paise;
  /** The agreed price per pair, or the asked price while approval is pending. */
  unitPrice: Paise;
  salespersonId: string;
  state: LineState;
  approval?: LineApproval;
  /** True when the pair was scanned (exact batch); false when picked from photos (oldest batch). */
  scanned: boolean;
}

export type PaymentMode = 'cash' | 'upi' | 'card';

export interface Payment {
  mode: PaymentMode;
  amount: Paise;
  reference?: string;
}

export interface SavedLine {
  variantId: string;
  batchId: string;
  qty: number;
  listPrice: Paise;
  unitPrice: Paise;
  mrp: Paise;
  landedCost: Paise;
  floorPrice: Paise;
  billDiscountShare: Paise;
  rate: number;
  taxable: Paise;
  tax: Paise;
  gross: Paise;
  salespersonId: string;
  approvalId?: string;
  approvedBy?: string;
}

export interface Bill {
  id: string;
  billNo: string;
  fy: string;
  billedAt: string;
  shiftId: string;
  createdBy: string;
  customerMobile?: string;
  priceMode: PriceMode;
  docType: 'tax_invoice' | 'bill_of_supply';
  lines: SavedLine[];
  listTotal: Paise;
  lineDiscount: Paise;
  billDiscount: Paise;
  billApprovalId?: string;
  taxable: Paise;
  tax: Paise;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  byRate: RateSummary[];
  roundOff: Paise;
  total: Paise;
  profit: Paise;
  payments: Payment[];
  status: 'paid' | 'cancelled';
  cancelReason?: string;
  cancelledBy?: string;
  cancelledAt?: string;
  synced: boolean;
}

export interface Shift {
  id: string;
  openedBy: string;
  openedAt: string;
  openingFloat: Paise;
  closedBy?: string;
  closedAt?: string;
  noteCounts?: NoteCounts;
  coins?: Paise;
  expected?: Paise;
  counted?: Paise;
  difference?: Paise;
}

export interface CashMovement {
  id: string;
  shiftId: string;
  kind: 'in' | 'out';
  amount: Paise;
  reason: string;
  staffId: string;
  at: string;
}

export type AuditKind =
  | 'bill_saved'
  | 'bill_cancelled'
  | 'line_removed'
  | 'shift_opened'
  | 'shift_closed'
  | 'cash_in'
  | 'cash_out'
  | 'staff_switch'
  | 'tags_printed'
  | 'design_saved'
  | 'vendor_added'
  | 'stock_received'
  | 'stock_counted'
  | 'lot_corrected'
  | 'demo_reset';

export interface AuditEvent {
  id: string;
  at: string;
  kind: AuditKind;
  staffId?: string;
  text: string;
  amount?: Paise;
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'countered' | 'expired';

export interface ApprovalRequest {
  id: string;
  createdAt: string;
  expiresAt: string;
  requestedBy: string;
  approverRole: 'manager' | 'owner';
  reason: ApprovalReason | 'bill_discount' | 'cancel_bill';
  /** Pairs covered by a price approval. */
  qty: number;
  /** For line requests. */
  lineKey?: string;
  variantId?: string;
  batchId?: string;
  listPrice: Paise;
  floorPrice: Paise;
  landedCost: Paise;
  /** Line requests: price per pair asked. Bill requests: bill discount asked. Cancellations: 0. */
  asked: Paise;
  /** Cancellations: the bill and the reason typed at the counter. */
  billId?: string;
  note?: string;
  discountPercent: number;
  status: ApprovalStatus;
  /** Approved: equals asked. Countered: the owner's price (line) or discount (bill). */
  decided?: Paise;
  decidedBy?: string;
  decidedAt?: string;
}
