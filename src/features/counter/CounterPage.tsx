import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BellRing, MessageCircle, Printer, Search, TriangleAlert } from 'lucide-react';
import { CameraButton } from '../../components/CameraScan';
import { PadInput } from '../../components/PadInput';
import { Button, Modal, PrintPortal } from '../../components/ui';
import { formatINR, rupees, type Paise } from '../../domain/money';
import {
  availableByBatch,
  buildLookups,
  computeCart,
  evaluateBillDiscount,
  evaluatePrice,
  findByTag,
  newLine,
  pickBatchForVariant,
  taxRuleFor,
} from '../../data/cart';
import { freeByBatch } from '../../data/online';
import { useOnline } from '../../data/onlineStore';
import { cartQtyByBatch, findOpenShift, keptByBatch } from '../../data/selectors';
import { APPROVAL_MINUTES, useApprovals, useCounter, useData } from '../../data/store';
import type { ApprovalRequest, Bill, CartLine, Design, Party, Payment, SavedLine, Staff, Variant } from '../../data/types';
import { formatTime, isValidMobile, printWithPage, uid } from '../../lib/util';
import { compareSizes } from '../../domain/sizes';
import { matchesWords, parseQuery, searchText } from '../../lib/search';
import { go } from '../../lib/router';
import { CATEGORIES, ProductGrid } from './ProductGrid';
import { SizePicker } from './SizePicker';
import { PriceEditor } from './PriceEditor';
import { BillTabs } from './BillTabs';
import { CartPanel, savingOf } from './CartPanel';
import { findCustomer } from './CustomerBox';
import { BillLanguage } from './CustomerCard';
import { DeliveryForm } from './DeliveryForm';
import { BestSellers, FilterBar } from './Finder';
import { Receipt, useBillLanguage, whatsAppLink } from './Receipt';
import { TargetBar } from './TargetBar';
import { ThisCounterDialog } from './ThisCounter';
import { TrialButton, TrialDialog } from './TrialList';
import { BillNoteDialog, CounterTools, KeysDialog } from './CounterTools';
import { altKey, dialogOpen } from './shortcuts';
import { fillCart, type Wanted } from '../../data/fillCart';
import { localDay } from '../../data/purchase';
import { goodUntil, itemText, quoteFor, quoteLines, quoteStatus } from '../../data/quotes';
import { noteBill, useSendExtras } from '../../live/actions/selling';
import { useSendRequests } from '../../live/actions/care';
import { placesOf, similarHere, type Wish } from '../../data/care';
import { billedTrial, takeOut, useCounterLook } from '../../data/counterWork';
import { sayThanks } from '../../data/display';
import { bestSellers, choicesOf, fitting, isFiltered, NO_FILTERS, type Filters } from '../../data/find';
import { play } from '../../lib/sound';
import { bookDelivery, keepLanguage, noteEvent, useSendWork } from '../../live/actions/counterWork';
import { MissedDialog } from '../missed/MissedDialog';
import { useFree, useWaiting } from '../missed/useFree';
import { InvoiceDialog } from '../bills/InvoiceDialog';
import { QuotePaper } from '../quotes/QuotePaper';
import { QuoteForm, useQuotes } from '../quotes/QuotesPage';

type Notify = (message: string, tone?: 'info' | 'warn' | 'error') => void;

export function makeRequest(fields: Omit<ApprovalRequest, 'id' | 'createdAt' | 'expiresAt' | 'status'>): ApprovalRequest {
  const created = new Date();
  return {
    ...fields,
    id: uid(),
    createdAt: created.toISOString(),
    expiresAt: new Date(created.getTime() + APPROVAL_MINUTES * 60_000).toISOString(),
    status: 'pending',
  };
}

/**
 * The billing screen. Prices that need approval are sent to the owner's or a manager's phone;
 * nothing is approved at the counter, because a PIN on a shared counter only says who is selling.
 */
export function CounterPage({ notify }: { notify: Notify }) {
  const settings = useData((s) => s.settings);
  const staffList = useData((s) => s.staff);
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const movements = useData((s) => s.movements);
  const shifts = useData((s) => s.shifts);
  const saveBill = useData((s) => s.saveBill);
  const log = useData((s) => s.log);

  const activeStaffId = useCounter((s) => s.activeStaffId);
  const lines = useCounter((s) => s.lines);
  const addLine = useCounter((s) => s.addLine);
  const updateLine = useCounter((s) => s.updateLine);
  const removeLine = useCounter((s) => s.removeLine);
  const clearCart = useCounter((s) => s.clearCart);
  const customerMobile = useCounter((s) => s.customerMobile);
  const setCustomerMobile = useCounter((s) => s.setCustomerMobile);
  const billDiscount = useCounter((s) => s.billDiscount);
  const billApproval = useCounter((s) => s.billApproval);
  const setBillDiscount = useCounter((s) => s.setBillDiscount);
  const setBillApproval = useCounter((s) => s.setBillApproval);
  const offerName = useCounter((s) => s.offerName);
  const parties = useData((s) => s.parties);

  const requests = useApprovals((s) => s.requests);
  const addRequest = useApprovals((s) => s.add);

  const lookups = useMemo(
    () => buildLookups({ designs, variants, batches, staff: staffList }),
    [designs, variants, batches, staffList],
  );
  const webOrders = useOnline((s) => s.orders);
  // Pairs kept aside for online orders are not for sale here.
  const stock = useMemo(() => freeByBatch(movements, webOrders, settings.locationId, Date.now()), [movements, webOrders, settings.locationId]);
  const available = useMemo(() => availableByBatch(stock, cartQtyByBatch(lines)), [stock, lines]);
  const active = activeStaffId ? lookups.staff.get(activeStaffId) : undefined;
  const openShift = findOpenShift(shifts);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [sizeFor, setSizeFor] = useState<Design | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [receipt, setReceipt] = useState<Bill | null>(null);
  const [dialog, setDialog] = useState<'keys' | 'note' | 'quote' | 'delivery' | 'counter' | 'trials' | null>(null);
  const [quotePaper, setQuotePaper] = useState<string | null>(null);
  const billNote = useCounter((s) => s.billNote);
  const quote = useCounter((s) => s.quote);
  const quoteToBill = useCounter((s) => s.quoteToBill);
  const quotes = useQuotes();
  useSendExtras();
  useSendRequests();
  useSendWork();
  const bills = useData((s) => s.bills);
  const delivery = useCounter((s) => s.delivery);
  const big = useCounterLook((s) => s.touch);
  const everywhere = useFree();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const toTell = useWaiting().filter((w) => w.here && !w.request.toldAt && w.request.locationId === settings.locationId).length;
  const [missing, setMissing] = useState<Wish | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const variantsByDesign = useMemo(() => {
    const map = new Map<string, Variant[]>();
    for (const v of variants) map.set(v.designId, [...(map.get(v.designId) ?? []), v]);
    for (const vs of map.values()) vs.sort((a, b) => a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size));
    return map;
  }, [variants]);

  const pairsByVariant = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of batches) map.set(b.variantId, (map.get(b.variantId) ?? 0) + Math.max(0, available.get(b.id) ?? 0));
    return map;
  }, [batches, available]);

  const pairsByDesign = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of variants) map.set(v.designId, (map.get(v.designId) ?? 0) + (pairsByVariant.get(v.id) ?? 0));
    return map;
  }, [variants, pairsByVariant]);

  const choices = useMemo(() => choicesOf(designs, variants, pairsByVariant, category), [designs, variants, pairsByVariant, category]);
  const best = useMemo(
    () => bestSellers(bills, settings.locationId, variants, pairsByVariant, new Date(Date.now() - 14 * 86_400_000).toISOString()),
    [bills, settings.locationId, variants, pairsByVariant],
  );
  const filtered = isFiltered(filters);
  /** With a filter on, a design shows only the sizes and pairs that fit it. */
  const fits = useMemo(() => {
    if (!filtered) return { variants: variantsByDesign, pairs: pairsByDesign };
    const own = new Map(designs.map((d) => [d.id, fitting(d, variantsByDesign.get(d.id) ?? [], filters, pairsByVariant)]));
    return { variants: own, pairs: new Map([...own].map(([id, vs]) => [id, vs.reduce((a, v) => a + (pairsByVariant.get(v.id) ?? 0), 0)])) };
  }, [filtered, filters, designs, variantsByDesign, pairsByDesign, pairsByVariant]);

  const parsed = useMemo(() => parseQuery(query), [query]);
  const shown = useMemo(
    () =>
      designs.filter((d) => {
        if (category !== 'all' && d.category !== category) return false;
        const dvs = fits.variants.get(d.id) ?? [];
        if (dvs.length === 0) return false; // added, but nothing received yet
        const text = searchText([d.name, d.designNo, d.category, d.occasion, d.searchTerms, d.brand ?? '', ...new Set(dvs.map((v) => v.colour))]);
        if (!matchesWords(parsed, text)) return false;
        if (parsed.size && !dvs.some((v) => v.size.toUpperCase() === parsed.size)) return false;
        return true;
      }),
    [designs, fits, category, parsed],
  );

  const result = useMemo(() => {
    try {
      return computeCart(lines, lookups, settings, billDiscount);
    } catch {
      return null;
    }
  }, [lines, lookups, settings, billDiscount]);

  // Expire unanswered approval requests.
  useEffect(() => {
    const t = window.setInterval(() => useApprovals.getState().expireOld(), 5_000);
    return () => window.clearInterval(t);
  }, []);

  // Apply decisions coming back from the owner's or manager's phone.
  useEffect(() => {
    for (const line of lines) {
      if (line.state !== 'pending' || !line.approval?.requestId) continue;
      const req = requests.find((r) => r.id === line.approval?.requestId);
      if (!req || req.status === 'pending') continue;
      const name = lookups.staff.get(req.decidedBy ?? '')?.name ?? 'Owner';
      if (req.status === 'approved') {
        updateLine(line.key, { state: 'ok', approval: { ...line.approval, approvedBy: req.decidedBy } });
        notify(`${name} approved ${formatINR(line.unitPrice, true)}`);
      } else if (req.status === 'countered' && req.decided !== undefined) {
        updateLine(line.key, { state: 'ok', unitPrice: req.decided, approval: { ...line.approval, approvedBy: req.decidedBy } });
        notify(`${name} offered ${formatINR(req.decided, true)} instead`, 'warn');
      } else if (req.status === 'rejected') {
        updateLine(line.key, { state: 'rejected' });
        notify(`${name} rejected the price`, 'error');
      } else if (req.status === 'expired') {
        updateLine(line.key, { state: 'needs_approval', approval: { ...line.approval, requestId: undefined } });
        notify('Approval request expired; ask again', 'warn');
      }
    }
    if (billApproval?.state === 'pending' && billApproval.approval.requestId) {
      const req = requests.find((r) => r.id === billApproval.approval.requestId);
      if (req && req.status !== 'pending') {
        if (req.status === 'approved' || req.status === 'countered') {
          const amount = req.status === 'countered' && req.decided !== undefined ? req.decided : billDiscount;
          setBillDiscount(amount, { state: 'ok', approval: { ...billApproval.approval, approvedBy: req.decidedBy } });
          notify(req.status === 'approved' ? 'Bill discount approved' : `Allowed ${formatINR(amount, true)} off instead`);
        } else if (req.status === 'rejected') {
          setBillApproval({ ...billApproval, state: 'rejected' });
          notify('Bill discount rejected', 'error');
        } else {
          setBillApproval({ ...billApproval, state: 'needs_approval', approval: { ...billApproval.approval, requestId: undefined } });
        }
      }
    }
  }, [requests, lines, billApproval, billDiscount, lookups, updateLine, setBillDiscount, setBillApproval, notify]);

  const requireStaff = useCallback((): Staff | null => {
    if (!active) {
      notify('Enter your PIN first', 'warn');
      return null;
    }
    return active;
  }, [active, notify]);

  /** Puts many pairs in an empty bill and says what is missing. */
  const fill = (wanted: Wanted[], staff: Staff, from: string): boolean => {
    // A bill just put aside gives its pairs back, so the count is made afresh.
    const free = availableByBatch(stock, cartQtyByBatch(useCounter.getState().lines));
    const filled = fillCart(wanted, { variants, batches, available: free, salesperson: staff });
    if (filled.lines.length === 0) {
      notify(`${from}: no pair of it is in stock`, 'error');
      return false;
    }
    for (const l of filled.lines) addLine(l);
    const missing = filled.missing.map((m) => `${itemText(m.variantId, { designs, variants })} × ${m.qty}`).join('; ');
    notify(missing ? `${from}. Not in stock: ${missing}` : from, missing ? 'warn' : 'info');
    return true;
  };

  // A quotation chosen under Quotations. The bill being made is put aside first.
  useEffect(() => {
    if (!quoteToBill || !active) return;
    useCounter.setState({ quoteToBill: null });
    const q = quotes.find((x) => x.id === quoteToBill);
    const status = q && quoteStatus(q, localDay());
    if (!q || status === 'billed' || status === 'cancelled') return notify('This quotation cannot be billed any more', 'error');
    if (lines.length > 0) useCounter.getState().holdBill(active.id);
    // A price without GST says nothing about a price with GST.
    const same = q.priceMode === settings.priceMode;
    if (!fill(q.lines.map((l) => ({ variantId: l.variantId, qty: l.qty, ...(same ? { rate: l.rate } : {}) })), active, `Quotation ${q.no}`)) return;
    useCounter.getState().setQuote({ id: q.id, no: q.no });
    setCustomerMobile(quoteFor(q, parties).mobile ?? '');
  }, [quoteToBill, active]);

  const onRepeat = () => {
    const staff = requireStaff();
    if (!staff) return;
    if (lines.length > 0) return notify('Save or hold this bill first', 'warn');
    const last = useData.getState().bills.find((b) => b.channel === 'retail' && b.status !== 'cancelled' && (b.locationId ?? settings.locationId) === settings.locationId);
    if (!last) return notify('No bill was made here yet', 'warn');
    fill(last.lines.map((l) => ({ variantId: l.variantId, qty: l.qty })), staff, `Same pairs as bill ${last.billNo}, at the price of today`);
  };

  const onQuote = () => {
    if (!requireStaff()) return;
    if (billDiscount > 0) return notify('Take off the bill discount first. In a quotation the price of each pair is lowered.', 'warn');
    setDialog('quote');
  };

  const onFewer = (line: CartLine) => {
    const salesperson = lookups.staff.get(line.salespersonId);
    // An approval counts for its number of pairs, so the price is checked again.
    if (salesperson) applyPrice(line, line.unitPrice, salesperson, { qty: line.qty - 1 });
    noteEvent('line_removed', [{ qty: 1, unitPrice: line.unitPrice }], itemText(line.variantId, { designs, variants }), active?.id);
  };

  const addVariant = (variant: Variant) => {
    const staff = requireStaff();
    if (!staff) return;
    const batch = pickBatchForVariant(variant.id, batches, available);
    if (!batch) {
      notify('No pair left in this size', 'warn');
      return;
    }
    addLine(newLine(batch, variant, staff.id, false));
    billedTrial(variant.id);
    setSizeFor(null);
    setMissing(null);
  };

  /** A size is already chosen above the pictures: then one tap is enough. */
  const onPickDesign = (design: Design) => {
    const only = filters.size ? fits.variants.get(design.id) ?? [] : [];
    if (only.length !== 1) return setSizeFor(design);
    addVariant(only[0]!);
    if (active) notify(`${itemText(only[0]!.id, { designs, variants })} is on the bill`);
  };

  const onShow = (variant: Variant) => {
    const staff = requireStaff();
    if (!staff) return;
    takeOut(variant.id, staff.id);
    notify(`${itemText(variant.id, { designs, variants })} is out to show`);
  };

  const onMissing = (wish: Wish) => {
    if (!requireStaff()) return;
    setSizeFor(null);
    setMissing(wish);
  };

  const onScan = (code: string) => {
    const staff = requireStaff();
    if (!staff) return;
    const found = findByTag(code, variants, batches);
    if (!found) {
      play('wrong');
      notify('Tag not recognised. Check the code or pick from photos.', 'error');
      return;
    }
    if ((available.get(found.batch.id) ?? 0) <= 0) {
      play('wrong');
      if (keptByBatch(settings.locationId).has(found.batch.id)) {
        notify('This pair is kept for a wedding order. Bill it from Wedding orders.', 'error');
        return;
      }
      notify('System shows no pair left in this lot; added anyway — check the stock count', 'warn');
    } else play('right');
    addLine(newLine(found.batch, found.variant, staff.id, true));
    billedTrial(found.variant.id);
  };

  const applyPrice = (line: CartLine, price: Paise, salesperson: Staff, extraPatch: Partial<CartLine> = {}): string | null => {
    const outcome = evaluatePrice(line, price, salesperson);
    if (outcome.kind === 'blocked') return outcome.message;
    updateLine(line.key, { ...outcome.patch, ...extraPatch });
    return null;
  };

  const onPriceConfirm = (line: CartLine, price: Paise): string | null => {
    if (!requireStaff()) return 'Enter your PIN first';
    const salesperson = lookups.staff.get(line.salespersonId);
    if (!salesperson) return 'Unknown salesperson';
    const err = applyPrice(line, price, salesperson);
    if (!err) setEditingKey(null);
    return err;
  };

  const onCycleSalesperson = (line: CartLine) => {
    if (!requireStaff()) return;
    const i = staffList.findIndex((s) => s.id === line.salespersonId);
    const next = staffList[(i + 1) % staffList.length];
    if (!next) return;
    if (line.unitPrice >= line.listPrice || line.approval?.approvedBy) {
      updateLine(line.key, { salespersonId: next.id });
      return;
    }
    // Re-check the price against the new salesperson's limit.
    const err = applyPrice(line, line.unitPrice, next, { salespersonId: next.id });
    if (err) notify(err, 'error');
  };

  const onAskApproval = (line: CartLine) => {
    if (!line.approval) return;
    const req = makeRequest({
      requestedBy: line.salespersonId,
      approverRole: line.approval.approver,
      reason: line.approval.reason,
      qty: line.qty,
      lineKey: line.key,
      variantId: line.variantId,
      batchId: line.batchId,
      listPrice: line.listPrice,
      floorPrice: line.floorPrice,
      landedCost: line.landedCost,
      asked: line.unitPrice,
      discountPercent: line.approval.discountPercent,
    });
    addRequest(req);
    updateLine(line.key, { state: 'pending', approval: { ...line.approval, requestId: req.id } });
    notify(`Sent to the ${line.approval.approver === 'owner' ? "owner's" : "manager's and owner's"} phone`);
  };

  const onRemove = (line: CartLine) => {
    removeLine(line.key);
    const design = lookups.designs.get(lookups.variants.get(line.variantId)?.designId ?? '');
    log('line_removed', `${design?.name ?? 'Item'} removed from the bill before saving`, active?.id, line.unitPrice);
    noteEvent('line_removed', [line], itemText(line.variantId, { designs, variants }), active?.id);
  };

  const onAskBillApproval = () => {
    if (!billApproval || !result) return;
    const req = makeRequest({
      requestedBy: active?.id ?? '',
      approverRole: billApproval.approval.approver,
      reason: 'bill_discount',
      qty: 1,
      listPrice: result.listTotal,
      floorPrice: lines.reduce((a, l) => a + l.floorPrice * l.qty, 0),
      landedCost: lines.reduce((a, l) => a + l.landedCost * l.qty, 0),
      asked: billDiscount,
      discountPercent: billApproval.approval.discountPercent,
    });
    addRequest(req);
    setBillApproval({ state: 'pending', approval: { ...billApproval.approval, requestId: req.id } });
    notify('Bill discount sent for approval');
  };

  const onBillDiscount = (amount: Paise): string | null => {
    const staff = requireStaff();
    if (!staff) return 'Enter your PIN first';
    if (amount === 0) {
      setBillDiscount(0, null);
      return null;
    }
    const outcome = evaluateBillDiscount(lines, lookups, settings, amount, staff);
    if (outcome.kind === 'blocked') return outcome.message;
    if (outcome.kind === 'ok') {
      setBillDiscount(amount, null);
      return null;
    }
    setBillDiscount(amount, {
      state: 'needs_approval',
      approval: { reason: outcome.reason, approver: outcome.approver, discountPercent: outcome.discountPercent },
    });
    return null;
  };

  const keys = useRef<Record<string, () => void>>({});
  keys.current = {
    KeyC: () => document.getElementById('bill-mobile')?.focus(),
    KeyH: () => active && useCounter.getState().holdBill(active.id),
    KeyR: onRepeat,
    KeyB: () => lines.length > 0 && setDiscountOpen(true),
    KeyN: () => lines.length > 0 && setDialog('note'),
    KeyQ: onQuote,
    KeyD: () => lines.length > 0 && setDialog('delivery'),
    KeyS: () => setDialog('trials'),
    KeyT: () => {
      const { held, tab, resumeBill } = useCounter.getState();
      const sorted = [...held].sort((a, b) => a.at.localeCompare(b.at));
      const next = sorted.find((h) => tab && h.at > tab.at) ?? sorted[0];
      if (active && next) resumeBill(next.id, active.id);
    },
  };
  // "/" jumps to search (a scanner types into it and presses Enter). Nothing happens behind an open window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialogOpen()) return;
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      const alt = altKey(e);
      const action = alt ? keys.current[alt] : typing ? undefined : e.key === '/' ? () => searchRef.current?.focus() : e.key === '?' ? () => setDialog('keys') : undefined;
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const blockers: string[] = [];
  if (!active) blockers.push('Enter your PIN');
  if (!openShift) blockers.push('Open the shift first');
  if (lines.length === 0) blockers.push('Add an item');
  if (lines.some((l) => l.state === 'needs_approval' || l.state === 'pending')) blockers.push('Waiting for approval');
  if (lines.some((l) => l.state === 'rejected')) blockers.push('Fix the rejected price');
  if (billApproval && billApproval.state !== 'ok') blockers.push('Bill discount needs approval');
  if (customerMobile && !isValidMobile(customerMobile)) blockers.push('Check the mobile number');
  if (!result && lines.length > 0) blockers.push('Bill discount is larger than the bill');

  // The pairs are saved first; the address goes to the server after the bill.
  const onSave = (payments: Payment[]) => {
    if (!result || !active || !openShift || blockers.length > 0) return;
    const saved: SavedLine[] = lines.map((l) => {
      const r = result.lines.find((x) => x.key === l.key);
      if (!r) throw new Error('Line missing from bill result');
      return {
        variantId: l.variantId,
        batchId: l.batchId,
        qty: l.qty,
        listPrice: l.listPrice,
        unitPrice: l.unitPrice,
        mrp: l.mrp,
        landedCost: l.landedCost,
        floorPrice: l.floorPrice,
        billDiscountShare: r.billDiscountShare,
        rate: r.rate,
        taxable: r.taxable,
        tax: r.tax,
        gross: r.gross,
        salespersonId: l.salespersonId,
        approvalId: l.approval?.requestId,
        approvedBy: l.approval?.approvedBy,
      };
    });
    let bill: Bill;
    try {
      bill = saveBill({
      shiftId: openShift.id,
      createdBy: active.id,
      customerMobile: customerMobile || undefined,
      customerId: findCustomer(parties, customerMobile)?.id,
      channel: 'retail',
      ...(offerName ? { offerName } : {}),
      priceMode: settings.priceMode,
      docType: result.docType,
      lines: saved,
      listTotal: result.listTotal,
      lineDiscount: result.lineDiscount,
      billDiscount: result.billDiscount,
      billApprovalId: billApproval?.approval.requestId,
      taxable: result.taxable,
      tax: result.tax,
      cgst: result.cgst,
      sgst: result.sgst,
      igst: result.igst,
      byRate: result.byRate,
      roundOff: result.roundOff,
      total: result.total,
      profit: result.profit,
      payments,
    });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'The bill was not saved', 'error');
      return;
    }
    if (billNote.trim() || quote) noteBill(bill.id, { ...(billNote.trim() ? { note: billNote.trim() } : {}), ...(quote ? { quoteId: quote.id } : {}) }, active.id);
    if (delivery) bookDelivery(delivery, bill, active.id);
    sayThanks(bill.total, savingOf(lines, bill));
    clearCart();
    setReceipt(bill);
    notify(`Bill ${bill.billNo} saved at ${formatTime(bill.billedAt)}`);
  };

  const wantedSize = parsed.size || filters.size || undefined;
  const editing = editingKey ? lines.find((l) => l.key === editingKey) : undefined;
  const billRef = useRef<HTMLElement>(null);
  const [billSeen, setBillSeen] = useState(false);
  useEffect(() => {
    if (!billRef.current) return;
    const watch = new IntersectionObserver(([e]) => setBillSeen(Boolean(e?.isIntersecting)), { rootMargin: '0px 0px -120px 0px' });
    watch.observe(billRef.current);
    return () => watch.disconnect();
  }, []);
  const editingVariant = editing ? lookups.variants.get(editing.variantId) : undefined;
  const editingDesign = editingVariant ? lookups.designs.get(editingVariant.designId) : undefined;
  const editingSalesperson = editing ? lookups.staff.get(editing.salespersonId) : undefined;

  return (
    <div className={`h-full min-h-0 overflow-y-auto lg:grid lg:overflow-hidden ${big ? 'big-buttons lg:grid-cols-[minmax(0,1fr)_440px]' : 'lg:grid-cols-[minmax(0,1fr)_400px]'}`}>
      <section className="p-4 lg:min-h-0 lg:overflow-y-auto">
        {!openShift ? (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
            <span className="flex items-center gap-2">
              <TriangleAlert size={16} /> Open the shift (count the opening cash) before saving bills.
            </span>
            <Button tone="warning" onClick={() => go('shift')}>
              Open shift
            </Button>
          </div>
        ) : null}
        <div className="flex items-center gap-2 rounded-2xl bg-white px-3 ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-brand-500">
          <Search size={18} className="text-slate-400" />
          <input
            ref={searchRef}
            className="w-full bg-transparent py-3 text-base outline-none"
            placeholder='Search "mojdi kaali 8", design no., or scan a tag  ( / )'
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && /^\d{12}$/.test(query.trim())) {
                onScan(query.trim());
                setQuery('');
              }
            }}
          />
          <CameraButton onCode={onScan} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 [&>div]:mt-0">
        <BillTabs staffId={active?.id} total={result?.total ?? 0} />
        <TrialButton onOpen={() => setDialog('trials')} />
        {active ? <CounterTools empty={lines.length === 0} note={billNote} quote={quote} onRepeat={onRepeat} onNote={() => setDialog('note')} onQuote={onQuote} onDelivery={() => setDialog('delivery')} onCounter={() => setDialog('counter')} /> : null}
        {toTell > 0 ? <Button tone="warning" className="py-1.5 text-xs" onClick={() => go('missed')}><BellRing size={14} /> {toTell} to tell: their size has come</Button> : null}
        </div>
        {active ? <TargetBar me={active} /> : null}
        {query === '' && category === 'all' && !filtered ? <BestSellers best={best} designs={lookups.designs} pairs={pairsByVariant} onPick={addVariant} /> : null}
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium ${
                category === c.id ? 'bg-brand-800 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <FilterBar value={filters} choices={choices} onChange={setFilters} />
        <div className="mt-4">
          <ProductGrid big={big} designs={shown} variantsByDesign={fits.variants} pairsByDesign={fits.pairs} onPick={onPickDesign} onNone={() => onMissing({ what: query.trim() })} />
        </div>
      </section>

      <aside ref={billRef} className="border-t border-slate-200 bg-white lg:min-h-0 lg:border-t-0 lg:border-l">
        <CartPanel
          lines={lines}
          lookups={lookups}
          settings={settings}
          result={result}
          customerMobile={customerMobile}
          billDiscount={billDiscount}
          billApproval={billApproval}
          blockers={blockers}
          onCustomerMobile={setCustomerMobile}
          onEditPrice={(l) => setEditingKey(l.key)}
          onRemove={onRemove}
          onFewer={onFewer}
          onAdd={(id) => {
            const variant = lookups.variants.get(id);
            if (variant) addVariant(variant);
          }}
          onCycleSalesperson={onCycleSalesperson}
          onAskApproval={onAskApproval}
          onResetPrice={(l) => {
            const salesperson = lookups.staff.get(l.salespersonId);
            if (salesperson) applyPrice(l, l.listPrice, salesperson);
          }}
          onOpenBillDiscount={() => setDiscountOpen(true)}
          onAskBillApproval={onAskBillApproval}
          onClear={() => {
            if (lines.length > 0) log('line_removed', `Bill cleared before saving (${lines.length} item(s))`, active?.id);
            noteEvent('bill_cleared', lines, itemText(lines[0]?.variantId ?? '', { designs, variants }), active?.id);
            clearCart();
          }}
          onSave={onSave}
          showMargin={active?.role === 'owner'}
          pairsByVariant={pairsByVariant}
        />
      </aside>
      {/* On a phone the bill is below the shoes: this bar shows it is filling, and goes to it. */}
      {lines.length > 0 && !billSeen ? (
        <div className="sticky bottom-0 p-3 lg:hidden">
          <Button tone="accent" className="w-full justify-between py-3 text-base shadow-lg" onClick={() => billRef.current?.scrollIntoView({ behavior: 'smooth' })}>
            <span>See the bill</span>
            <span className="num">{lines.reduce((a, l) => a + l.qty, 0)} · {formatINR(result?.total ?? 0)}</span>
          </Button>
        </div>
      ) : null}

      {sizeFor ? (
        <SizePicker
          design={sizeFor}
          variants={variantsByDesign.get(sizeFor.id) ?? []}
          pairsByVariant={pairsByVariant}
          highlightSize={wantedSize}
          onShow={onShow}
          elsewhere={(id) => placesOf(id, batches, everywhere).filter((p) => p.locationId !== settings.locationId)}
          similar={wantedSize && !(variantsByDesign.get(sizeFor.id) ?? []).some((v) => v.size.toUpperCase() === wantedSize && (pairsByVariant.get(v.id) ?? 0) > 0) ? similarHere(sizeFor, wantedSize, { designs, variants }, pairsByVariant) : []}
          onPick={addVariant}
          onMissing={(v) => onMissing(v ? { variantId: v.id, designId: v.designId, size: v.size } : { designId: sizeFor.id, ...(parsed.size && !(variantsByDesign.get(sizeFor.id) ?? []).some((x) => x.size.toUpperCase() === parsed.size) ? { size: parsed.size } : {}) })}
          onClose={() => setSizeFor(null)}
        />
      ) : null}
      {missing && active ? (
        <MissedDialog wish={missing} staffId={active.id} mobile={customerMobile} pairsByVariant={pairsByVariant} onPick={addVariant} onClose={() => setMissing(null)} notify={notify} />
      ) : null}

      {editing && editingSalesperson && active ? (
        <PriceEditor
          line={editing}
          design={editingDesign}
          variant={editingVariant}
          salesperson={editingSalesperson}
          showMoney={active.role === 'owner'}
          codeWord={settings.codeWord}
          taxRule={taxRuleFor(editingDesign, settings)}
          priceMode={settings.priceMode}
          onConfirm={(price) => onPriceConfirm(editing, price)}
          onClose={() => setEditingKey(null)}
        />
      ) : null}

      {discountOpen ? (
        <BillDiscountDialog
          current={billDiscount}
          onApply={(amount) => {
            const err = onBillDiscount(amount);
            if (!err) setDiscountOpen(false);
            return err;
          }}
          onClose={() => setDiscountOpen(false)}
        />
      ) : null}

      {dialog === 'keys' ? <KeysDialog onClose={() => setDialog(null)} /> : null}
      {dialog === 'counter' ? <ThisCounterDialog onKeys={() => setDialog('keys')} onClose={() => setDialog(null)} /> : null}
      {dialog === 'trials' ? <TrialDialog onBill={(id) => { const v = lookups.variants.get(id); if (v) addVariant(v); }} onClose={() => setDialog(null)} /> : null}
      {dialog === 'delivery' ? (
        <DeliveryForm start={delivery ?? deliveryStart(findCustomer(parties, customerMobile), customerMobile)} notify={notify} onKeep={useCounter.getState().setDelivery} onRemove={delivery ? () => useCounter.getState().setDelivery(null) : undefined} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'note' ? <BillNoteDialog onClose={() => setDialog(null)} /> : null}
      {dialog === 'quote' ? (
        <QuoteForm
          start={{ validUntil: goodUntil(localDay()), lines: quoteLines(lines), ...quoteBuyer(parties, customerMobile), ...(billNote ? { note: billNote } : {}) }}
          notify={notify} onClose={() => setDialog(null)}
          onSaved={(q) => {
            setDialog(null);
            // If this bill is saved after all, the quotation is done.
            useCounter.getState().setQuote({ id: q.id, no: q.no });
            setQuotePaper(q.id);
          }}
        />
      ) : null}
      {quotePaper && quotes.some((q) => q.id === quotePaper) ? <QuotePaper quote={quotes.find((q) => q.id === quotePaper)!} onClose={() => setQuotePaper(null)} /> : null}

      {receipt ? <ReceiptDialog bill={receipt} onClose={() => setReceipt(null)} /> : null}
    </div>
  );
}

const deliveryStart = (party: Party | undefined, mobile: string) => ({
  ...(party ? { name: party.name } : {}), ...(isValidMobile(mobile) ? { mobile } : {}), ...(party?.address ? { address: party.address } : {}),
});

function quoteBuyer(parties: readonly Party[], mobile: string): { partyId?: string; mobile?: string } {
  const party = findCustomer(parties, mobile);
  return party ? { partyId: party.id } : mobile ? { mobile } : {};
}

function BillDiscountDialog({
  current,
  onApply,
  onClose,
}: {
  current: Paise;
  onApply: (amount: Paise) => string | null;
  onClose: () => void;
}) {
  const [value, setValue] = useState(current ? String(current / 100) : '');
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const err = onApply(rupees(Number(value) || 0));
    if (err) setError(err);
  };
  return (
    <Modal
      title="Discount on the whole bill"
      size="sm"
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          {current > 0 ? (
            <Button onClick={() => onApply(0)} tone="ghost">
              Remove
            </Button>
          ) : null}
          <Button tone="primary" onClick={submit}>
            Apply
          </Button>
        </div>
      }
    >
      <label className="text-sm font-medium text-slate-700" htmlFor="bill-discount">
        Amount off (₹)
      </label>
      <PadInput
        id="bill-discount"
        autoFocus
        inside
        dot
        className="num mt-1 w-full rounded-xl px-3 py-3 text-2xl font-bold ring-2 ring-brand-500 outline-none"
        value={value}
        onValue={(v) => {
          setValue(v);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit();
        }}
      />
      <p className="mt-2 text-xs text-slate-500">
        The discount is spread over the items by value. Above your limit it needs approval from a phone; if it takes any pair
        below its floor price, the owner must approve.
      </p>
      {error ? <p className="mt-2 text-sm font-medium text-rose-600">{error}</p> : null}
    </Modal>
  );
}

export function ReceiptDialog({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const settings = useData((s) => s.settings);
  const usual = useBillLanguage(bill);
  const [chosen, setLang] = useState<typeof usual | null>(null);
  const lang = chosen ?? usual;
  const staffId = useCounter((s) => s.activeStaffId);
  const wa = whatsAppLink(bill, settings, lang);
  const [a4, setA4] = useState(false);
  if (a4) return <InvoiceDialog bill={bill} onClose={() => setA4(false)} />;
  return (
    <Modal
      title={`Bill ${bill.billNo}`}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => printWithPage('margin: 0')}>
            <Printer size={16} /> Print
          </Button>
          <Button onClick={() => setA4(true)}>A4 / A5 invoice</Button>
          {wa ? (
            <a
              href={wa}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700"
            >
              <MessageCircle size={16} /> WhatsApp
            </a>
          ) : null}
          <Button tone="primary" onClick={onClose}>
            New bill
          </Button>
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-500">Bill in</span>
        <BillLanguage value={lang} onChange={(id) => { setLang(id); if (bill.customerId && staffId) void keepLanguage(bill.customerId, id, staffId); }} />
      </div>
      <div className="rounded-xl bg-slate-50 p-3">
        <Receipt bill={bill} lang={lang} />
      </div>
      <PrintPortal>
        <Receipt bill={bill} lang={lang} />
      </PrintPortal>
    </Modal>
  );
}
