import type { Bill } from './types';

/**
 * Turns a bill saved on the device into the JSON that the post_bill() database function takes.
 * The bill id is made on the device, so sending the same bill twice is harmless.
 */
export interface PostBillContext {
  businessId: string;
  deviceId: string;
  /** Maps the device's local approval ids to database approval ids (the same ids once synced). */
  approvalId?: (localId: string) => string;
  /** A bill keeps only the name of its offer; the database wants the offer's id. */
  offerId?: (name: string) => string;
}

export function toPostBillPayload(bill: Bill, ctx: PostBillContext) {
  // What is not paid is udhaar for the database, so it is not sent as a payment.
  const paid = bill.payments.filter((p) => p.mode !== 'credit');
  const mapApproval = (id: string | undefined) => (id ? (ctx.approvalId ? ctx.approvalId(id) : id) : null);
  return {
    id: bill.id,
    business_id: ctx.businessId,
    device_id: ctx.deviceId,
    shift_id: bill.shiftId,
    bill_no: bill.billNo,
    fy: bill.fy,
    billed_at: bill.billedAt,
    customer_id: bill.customerId ?? null,
    customer_mobile: bill.customerMobile ?? null,
    offer_id: (bill.offerName && ctx.offerId?.(bill.offerName)) || null,
    doc_type: bill.docType,
    price_mode: bill.priceMode,
    inter_state: bill.interState ?? false,
    list_total: bill.listTotal,
    line_discount: bill.lineDiscount,
    bill_discount: bill.billDiscount,
    taxable: bill.taxable,
    tax: bill.tax,
    cgst: bill.cgst,
    sgst: bill.sgst,
    igst: bill.igst,
    round_off: bill.roundOff,
    total: bill.total,
    approval_id: mapApproval(bill.billApprovalId),
    status: paid.length < bill.payments.length ? 'credit' : 'paid',
    created_by: bill.createdBy,
    lines: bill.lines.map((l) => ({
      batch_id: l.batchId,
      qty: l.qty,
      list_price: l.listPrice,
      unit_price: l.unitPrice,
      bill_discount_share: l.billDiscountShare,
      gst_rate: l.rate,
      taxable: l.taxable,
      tax: l.tax,
      gross: l.gross,
      salesperson_id: l.salespersonId,
      approval_id: mapApproval(l.approvalId),
    })),
    payments: paid.map((p) => ({ mode: p.mode, amount: p.amount, reference: p.reference ?? null })),
  };
}
