import { create } from 'zustand';
import type { ReceiveInput } from '../data/purchase';
import { useOffers } from '../data/offerStore';
import { useApprovals, useCounter, useData, type DataState } from '../data/store';
import { toPostBillPayload } from '../data/sync';
import type { ApprovalRequest, Bill, CreditNote, Party, SalesReturn } from '../data/types';
import type { StatementRow } from '../domain/ageing';
import { formatINR } from '../domain/money';
import { uid } from '../lib/util';
import { ServerError, type Api } from './api';
import { LIVE_MODULES, modulesOf } from './modules';
import { blockedBy, enqueue, useOutbox, waiting, type Queued } from './outbox';
import { buildState, offersOf, readFound, toApproval, type FoundBills, type Photos, type SnapApproval, type Snapshot, type SnapshotAnswer } from './snapshot';

/*
 * Keeps the screens and the database in step.
 *
 *   server --shop_snapshot()--> last answer, kept on the device --+
 *                                                                 +--> the stores the screens read
 *   screens --> outbox, kept on the device, sent in order --------+
 *
 * The screens never wait for the network. Whatever the server has not confirmed stays in the outbox.
 */

export type Phase = 'starting' | 'login' | 'no_shop' | 'blocked' | 'no_connection' | 'other_tab' | 'ready';
export type Tone = 'info' | 'warn' | 'error';

interface LiveState {
  phase: Phase;
  /** Shown on the screen of the phase, for example why the login ended. */
  note: string;
  snapshot: Snapshot | null;
  online: boolean;
  /** When the server was last heard. */
  heardAt: number | null;
  /** Place chosen on an owner's or manager's login. A counter has its own. */
  place: string | null;
  /** Modules asked for so far. old: the database lacks a migration. failed: no answer yet. */
  modules: Record<string, 'loading' | 'ready' | 'old' | 'failed'>;
}

const PLACE = 'foslive-place';
const stored = (key: string) => (typeof localStorage === 'undefined' ? null : localStorage.getItem(key));

export const useLive = create<LiveState>()(() => ({
  phase: 'starting', note: '', snapshot: null, online: true, heardAt: null, place: stored(PLACE), modules: {},
}));

export const isCounter = (s: LiveState): boolean => Boolean(s.snapshot?.device);

/** Messages for the person that do not come from a tap on the screen. */
let listener: (message: string, tone: Tone) => void = () => undefined;
export const onSay = (fn: typeof listener): (() => void) => {
  listener = fn;
  return () => void (listener = () => undefined);
};
const say = (message: string, tone: Tone = 'info') => listener(message, tone);

export interface Saved {
  user: string;
  snapshot: Snapshot;
  photos: Photos;
  /** Answers of the modules that also work without internet. */
  modules?: Record<string, unknown>;
}
/** The last answer of the server, kept on the device. */
export interface Cache {
  load: () => Promise<Saved | undefined>;
  save: (saved: Saved) => Promise<unknown>;
}

export const OLD_DATABASE = 'The database is older than this app. Run the newest file of supabase/migrations in the SQL Editor.';
const NOT_YET = 'This part is not connected to the database yet, so nothing was saved';
const RETRY_REFUSED_MS = 5 * 60_000;
const FULL_REFRESH_MS = 10 * 60_000;
/** After this long, the same amount from the same person is taken as new money and not as a second try. */
const SAME_PAPER_MS = 10 * 60_000;
const text = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
const duplicate = (e: unknown, constraint: string) => e instanceof ServerError && e.code === '23505' && e.message.includes(constraint);

/** The papers in the outbox belong to one counter, or to one person's login. */
const ownerKey = (s: Snapshot) => (s.device ? `device:${s.device.id}` : `office:${s.business.id}:${s.me ?? ''}`);

export interface TakeReturn {
  billId: string;
  lines: { billLine: number; qty: number; damaged: boolean }[];
  reason: string;
  settle: SalesReturn['settle'];
  staffId: string;
  /** On an owner's or manager's login: the counter whose drawer and return numbers are used. */
  deviceId?: string;
}
export interface TakeMoney {
  partyId: string;
  amount: number;
  /** cash: a counter's drawer. home: cash kept elsewhere. */
  how: 'cash' | 'home' | 'upi' | 'bank' | 'card';
  reference: string;
  staffId: string;
  deviceId?: string;
}

export class Engine {
  private user = '';
  private anonymous = false;
  private photos: Photos = {};
  private running: Promise<void> | null = null;
  private again: { force: boolean } | null = null;
  private retriedAt = 0;
  private fullAt = 0;
  private readonly tries = new Map<string, { input: string; id: string; at: number }>();

  private readonly wanted = new Set<string>(LIVE_MODULES.filter((m) => m.always).map((m) => m.name));
  /** stamp: of the shop when the answer was asked. */
  private readonly answers = new Map<string, { stamp: string; data: unknown }>();

  private readonly api: Api;
  private readonly cache: Cache;
  constructor(api: Api, cache: Cache) {
    this.api = api;
    this.cache = cache;
  }

  private get snap(): Snapshot {
    const { snapshot } = useLive.getState();
    if (!snapshot) throw new Error('The shop is not loaded yet');
    return snapshot;
  }

  /** Opens with the last answer when there is one, so a counter starts with no internet. */
  async start(user: string, anonymous = false): Promise<void> {
    this.user = user;
    this.anonymous = anonymous;
    this.photos = {};
    const saved = await this.cache.load().catch(() => undefined);
    if (saved?.user === user) {
      this.photos = saved.photos;
      this.answers.clear();
      for (const [name, data] of Object.entries(saved.modules ?? {})) this.answers.set(name, { stamp: '', data });
      useLive.setState({ modules: Object.fromEntries([...this.answers.keys()].map((name) => [name, 'ready' as const])) });
      this.adopt(saved.snapshot);
      void this.sync({ force: true });
      return;
    }
    useLive.setState({ phase: 'starting', snapshot: null });
    await this.sync({ force: true });
    if (useLive.getState().phase === 'starting') useLive.setState({ phase: 'no_connection' });
  }

  private adopt(snapshot: Snapshot): void {
    const { owner, items } = useOutbox.getState();
    const key = ownerKey(snapshot);
    if (owner !== key && waiting(items).length === 0) useOutbox.setState({ owner: key, items: [], seq: {} });
    useLive.setState({ snapshot, phase: 'ready', note: '' });
    installActions(this, snapshot);
    this.show();
    const counter = useCounter.getState();
    const active = snapshot.staff.find((s) => s.id === counter.activeStaffId && s.active);
    if (!snapshot.device) counter.setActiveStaff(snapshot.me);
    else if (!active) counter.setActiveStaff(null);
  }

  /** Puts the last answer and the outbox together for the screens. */
  show(): void {
    const { items, seq } = useOutbox.getState();
    const mine = this.outboxIsMine();
    let state = buildState(this.snap, this.photos, mine ? items : [], mine ? seq : {}, useLive.getState().place);
    useOffers.setState({ offers: offersOf(this.snap) });
    for (const m of LIVE_MODULES) {
      const answer = this.answers.get(m.name);
      if (answer) state = { ...state, ...m.fill(answer.data as never, this.snap, state) };
    }
    useData.setState(state);
  }

  /** Called when a screen opens: its modules are loaded, and from then on kept up to date. */
  async want(route: string): Promise<void> {
    const names = modulesOf(route, this.snap.device !== null).map((m) => m.name);
    for (const n of names) this.wanted.add(n);
    if (names.some((n) => !this.answers.has(n) || useLive.getState().modules[n] !== 'ready')) await this.sync();
    // With no internet the server was not even asked for the module, so nobody has said "failed" yet.
    const missing = names.filter((n) => !this.answers.has(n) && !['old', 'failed'].includes(useLive.getState().modules[n] ?? ''));
    if (missing.length > 0) useLive.setState((s) => ({ modules: { ...s.modules, ...Object.fromEntries(missing.map((n) => [n, 'failed' as const])) } }));
  }

  private async loadModules(): Promise<void> {
    const { stamp } = this.snap;
    const due = LIVE_MODULES.filter((m) => this.wanted.has(m.name) && this.answers.get(m.name)?.stamp !== stamp);
    if (due.length === 0) return;
    const mark = (name: string, how: LiveState['modules'][string]) => useLive.setState((s) => ({ modules: { ...s.modules, [name]: how } }));
    let lost: unknown = null;
    await Promise.all(due.map(async (m) => {
      if (!this.answers.has(m.name)) mark(m.name, 'loading');
      try {
        this.answers.set(m.name, { stamp, data: await this.api.call(m.fn) });
        mark(m.name, 'ready');
      } catch (e) {
        const old = e instanceof ServerError && e.code === 'PGRST202';
        // An answer from before stays on the screen.
        if (!this.answers.has(m.name) || old) mark(m.name, old ? 'old' : 'failed');
        if (e instanceof ServerError && !e.refused) lost = e;
        else if (!old) say(text(e), 'error');
      }
    }));
    this.show();
    if (due.some((m) => m.always)) await this.keep(this.snap);
    if (lost) throw lost;
  }

  outboxIsMine(): boolean {
    return useOutbox.getState().owner === ownerKey(this.snap);
  }

  choosePlace(id: string): void {
    localStorage.setItem(PLACE, id);
    useLive.setState({ place: id });
    this.show();
  }

  /** Sends what is waiting, then asks for what changed. Calls during a run are joined into one more run. */
  sync(options: { force?: boolean; retry?: boolean } = {}): Promise<void> {
    if (options.retry) this.retriedAt = 0;
    if (this.running) {
      this.again = { force: Boolean(this.again?.force || options.force) };
      return this.running;
    }
    this.running = (async () => {
      let force = Boolean(options.force);
      for (;;) {
        await this.once(force);
        if (!this.again) break;
        force = this.again.force;
        this.again = null;
      }
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async once(force: boolean): Promise<void> {
    try {
      if (useLive.getState().snapshot && this.outboxIsMine()) await this.send();
      await this.refresh(force || Date.now() - this.fullAt > FULL_REFRESH_MS);
      useLive.setState({ online: true, heardAt: Date.now() });
    } catch (e) {
      this.again = null;
      if (e instanceof ServerError && !e.refused) useLive.setState({ online: false });
      else {
        const old = e instanceof ServerError && e.code === 'PGRST202';
        const note = old ? OLD_DATABASE : text(e);
        useLive.setState({ online: true, note });
        say(note, 'error');
      }
    }
  }

  private async send(): Promise<void> {
    if (Date.now() - this.retriedAt > RETRY_REFUSED_MS) {
      this.retriedAt = Date.now();
      if (useOutbox.getState().items.some((i) => i.error)) {
        useOutbox.setState((s) => ({ items: s.items.map(({ error: _, ...i }) => i) }));
      }
    }
    for (;;) {
      const { items } = useOutbox.getState();
      const next = items.find((i) => i.sentAt === undefined && !i.error && !blockedBy(i, items));
      if (!next) return;
      // The same paper may be typed again while it travels; then the newer one stays waiting.
      const mark = (patch: Partial<Queued>) =>
        useOutbox.setState((s) => ({ items: s.items.map((i) => (i.key === next.key && i.at === next.at ? ({ ...i, ...patch } as Queued) : i)) }));
      try {
        await this.sendOne(next);
        mark({ sentAt: Date.now() });
        if (next.kind === 'bill') useData.getState().markSynced([next.bill.id]);
      } catch (e) {
        if (!(e instanceof ServerError) || !e.refused) throw e;
        mark({ error: e.message });
        say(`The server refused something from this device: ${e.message}`, 'error');
      }
    }
  }

  /** Sending again after a lost answer is harmless: every paper has its id from the device. */
  private async sendOne(q: Queued): Promise<void> {
    const business_id = this.snap.business.id;
    const device = this.snap.device;
    if (q.kind === 'party') {
      const p = q.party;
      try {
        await this.api.insert('parties', {
          id: p.id, business_id, kind: p.kind, name: p.name, mobile: p.mobile ?? null, gstin: p.gstin ?? null, state_code: p.stateCode || p.gstin?.slice(0, 2) || null,
          address: p.address ?? null, marketing_consent: p.marketingConsent ?? false, consent_at: p.consentAt ?? null, credit_limit: p.creditLimit ?? 0,
          credit_days: p.creditDays ?? 0, price_list: p.priceList ?? 'retail', broker_id: p.brokerId || null,
        });
      } catch (e) {
        if (duplicate(e, 'parties_pkey')) return;
        if (!duplicate(e, 'parties_mobile') || p.kind !== 'customer') throw e;
        await this.useExistingCustomer(p.id, p.mobile ?? '');
      }
    } else if (q.kind === 'design') {
      const d = q.design;
      const photosMissing = !d.photos && this.snap.designs.some((x) => x.id === d.id && x.photo_key && this.photos[d.id]?.key !== x.photo_key);
      const row = {
        design_no: d.designNo, name: d.name, category: d.category, occasion: d.occasion || null, style: d.style, colour_hex: d.colourHex, accent_hex: d.accentHex,
        tax_class: d.taxClass, hsn: d.hsn, search_terms: d.searchTerms,
        // Missing means not known here, so the brand on the server stays.
        ...(d.brand === undefined ? {} : { brand: d.brand.trim() || null }), ...(photosMissing ? {} : { photos: d.photos ?? [] }),
      };
      try {
        await this.api.insert('designs', { id: d.id, business_id, ...row });
      } catch (e) {
        if (!duplicate(e, 'designs_pkey')) throw e;
        await this.api.update('designs', d.id, row);
      }
    } else if (!device) {
      throw new ServerError('Only a counter can send this', '', true);
    } else if (q.kind === 'shift_open') {
      const s = q.shift;
      await this.insertOnce('shifts', {
        id: s.id, business_id, location_id: device.location_id, device_id: device.id, opened_by: s.openedBy, opened_at: s.openedAt, opening_float: s.openingFloat,
      });
    } else if (q.kind === 'cash') {
      const c = q.move;
      await this.insertOnce('cash_movements', { id: c.id, business_id, shift_id: c.shiftId, kind: c.kind, amount: c.amount, reason: c.reason, staff_id: c.staffId, created_at: c.at });
    } else if (q.kind === 'bill') {
      const offers = this.snap.offers;
      const offerId = (name: string) => offers.find((o) => o.name === name)?.id ?? '';
      await this.api.call('post_bill', { p_bill: toPostBillPayload(q.bill, { businessId: business_id, deviceId: device.id, offerId }) });
    } else {
      const s = q.shift;
      try {
        await this.api.call('close_shift', { p_shift: s.id, p_staff: s.closedBy, p_note_counts: s.noteCounts ?? {}, p_coins: s.coins ?? 0 });
      } catch (e) {
        if (!(e instanceof ServerError && e.message.includes('already closed'))) throw e;
      }
    }
  }

  private async insertOnce(table: 'shifts' | 'cash_movements', row: Record<string, unknown>): Promise<void> {
    try {
      await this.api.insert(table, row);
    } catch (e) {
      if (!duplicate(e, `${table}_pkey`)) throw e;
    }
  }

  /** Another counter added the same mobile number first: bills waiting here go to that customer. */
  private async useExistingCustomer(id: string, mobile: string): Promise<void> {
    const answer = await this.api.call<SnapshotAnswer>('shop_snapshot');
    const other = 'parties' in answer ? answer.parties.find((p) => p.kind === 'customer' && p.mobile === mobile) : undefined;
    if (!other) throw new ServerError('This mobile number is already in use', '23505', true);
    useOutbox.setState((s) => ({
      items: s.items.map((i) => (i.kind === 'bill' && i.bill.customerId === id ? { ...i, bill: { ...i.bill, customerId: other.id } } : i)),
    }));
  }

  private async refresh(force: boolean): Promise<void> {
    const asked = Date.now();
    const answer = await this.api.call<SnapshotAnswer>('shop_snapshot', { p_stamp: force ? null : (useLive.getState().snapshot?.stamp ?? null) });
    // Only a counter has an anonymous login; without a shop it was turned off.
    if (answer.role === null) return useLive.setState(this.anonymous ? { phase: 'blocked', note: 'counter' } : { phase: 'no_shop', snapshot: null });
    if ('blocked' in answer) return useLive.setState({ phase: 'blocked', note: answer.role === 'device' ? 'counter' : answer.role });
    if ('same' in answer) return this.loadModules();
    const snapshot = answer as Snapshot;
    this.fullAt = asked;
    // First kept on the device, and only then the sent papers leave the outbox. Otherwise losing power
    // in between would lose a bill number that is already used.
    const saved = await this.keep(snapshot);
    if (saved) useOutbox.setState((s) => ({ items: s.items.filter((i) => i.sentAt === undefined || i.sentAt >= asked) }));
    this.adopt(snapshot);
    await this.loadModules();
    await this.fetchPhotos(snapshot);
  }

  private async keep(snapshot: Snapshot): Promise<boolean> {
    try {
      const modules = Object.fromEntries(LIVE_MODULES.filter((m) => m.always && this.answers.has(m.name)).map((m) => [m.name, this.answers.get(m.name)!.data]));
      await this.cache.save({ user: this.user, snapshot, photos: this.photos, modules });
      return true;
    } catch {
      return false;
    }
  }

  private async fetchPhotos(snapshot: Snapshot): Promise<void> {
    const missing = snapshot.designs.filter((d) => d.photo_key && this.photos[d.id]?.key !== d.photo_key).map((d) => d.id);
    if (missing.length === 0) return;
    for (let i = 0; i < missing.length; i += 20) {
      const rows = await this.api.call<{ id: string; photo_key: string; photos: string[] }[]>('design_photos', { p_designs: missing.slice(i, i + 20) });
      for (const r of rows) this.photos = { ...this.photos, [r.id]: { key: r.photo_key, photos: r.photos } };
      this.show();
    }
    await this.keep(snapshot);
  }

  // --- Approvals ---------------------------------------------------------------------------------

  async pollApprovals(): Promise<void> {
    let rows: SnapApproval[];
    try {
      rows = await this.api.call<SnapApproval[]>('recent_approvals');
    } catch {
      return; // the next sync shows that there is no internet
    }
    const { requests } = useApprovals.getState();
    const { batches } = useData.getState();
    const fromServer = rows.map((r) => {
      const mine = requests.find((x) => x.id === r.id);
      const next = toApproval(r, batches, mine);
      // The seconds are whole, so a small difference is no change.
      return mine && Math.abs(Date.parse(mine.expiresAt) - Date.parse(next.expiresAt)) < 5_000 ? { ...next, expiresAt: mine.expiresAt } : next;
    });
    const known = new Set(fromServer.map((r) => r.id));
    const next = [...requests.filter((r) => !known.has(r.id) && Date.parse(r.createdAt) > Date.now() - 86_400_000), ...fromServer];
    if (JSON.stringify(next) === JSON.stringify(requests)) return;
    useApprovals.setState({ requests: next });
    for (const r of fromServer) {
      const before = requests.find((x) => x.id === r.id);
      // The decision is written on the wedding order, so that is read again.
      if (r.lineKey?.startsWith('order:') && before?.status === 'pending' && r.status !== 'pending') void this.sync();
      if (r.reason !== 'cancel_bill' || r.status !== 'approved' || !before || before.status !== 'pending') continue;
      const { bills, staff } = useData.getState();
      say(`Bill ${bills.find((b) => b.id === r.billId)?.billNo ?? ''} cancelled with ${staff.find((s) => s.id === r.decidedBy)?.name ?? 'the owner'}'s approval; stock is back`, 'warn');
      void this.sync();
    }
  }

  /** Asked at once or not at all: an answer that comes hours later helps nobody at the counter. */
  async ask(r: ApprovalRequest): Promise<void> {
    try {
      if (r.billId) {
        await this.sync();
        if (waiting(useOutbox.getState().items).some((i) => i.kind === 'bill' && i.bill.id === r.billId)) {
          throw new Error('This bill has not reached the server yet. Ask again when it has.');
        }
      }
      const place = this.snap.device?.location_id ?? useData.getState().bills.find((b) => b.id === r.billId)?.locationId ?? useData.getState().settings.locationId;
      await this.api.insert('approval_requests', {
        id: r.id, business_id: this.snap.business.id, location_id: place, requested_by: r.requestedBy, approver_role: r.approverRole, reason: r.reason, qty: r.qty,
        batch_id: r.batchId ?? null, bill_id: r.billId ?? null, note: r.note ?? null, asked_price: r.reason === 'cancel_bill' ? null : r.asked,
        list_price: r.reason === 'bill_discount' ? r.listPrice : null,
      });
    } catch (e) {
      useApprovals.setState((s) => ({ requests: s.requests.map((x) => (x.id === r.id && x.status === 'pending' ? { ...x, status: 'expired' } : x)) }));
      say(e instanceof ServerError && !e.refused ? 'No internet, so approval cannot be asked now' : text(e), 'error');
    }
  }

  async decide(id: string, decision: 'approved' | 'rejected' | 'countered', price: number | undefined): Promise<void> {
    try {
      await this.api.call('decide_approval', { p_request: id, p_decision: decision, p_price: price ?? null });
    } catch (e) {
      say(text(e), 'error');
    }
    await this.pollApprovals();
    void this.sync();
  }

  // --- Work that needs the server --------------------------------------------------------------------

  /**
   * A paper that is saved on the server at once or not at all. When the answer is lost and the person
   * saves the same thing again, it goes with the same id, so the server keeps it once.
   * what: one word for the kind of paper. Use "money..." when the same amount can honestly come twice.
   */
  private async direct<T>(what: string, typed: object, send: (id: string) => Promise<T>): Promise<{ id: string; answer: T }> {
    const input = JSON.stringify(typed);
    const before = this.tries.get(what);
    const again = before?.input === input && (!what.startsWith('money') || Date.now() - before.at < SAME_PAPER_MS);
    const { id } = again ? before : { id: uid() };
    this.tries.set(what, { input, id, at: Date.now() });
    let answer: T;
    try {
      answer = await send(id);
    } catch (e) {
      if (e instanceof ServerError && e.refused) this.tries.delete(what);
      else if (e instanceof ServerError) throw new Error('The answer of the server did not arrive. Press again: it is saved only once.');
      throw e;
    }
    this.tries.delete(what);
    await this.sync({ force: true });
    return { id, answer };
  }

  private async needInternet(message: string): Promise<void> {
    await this.sync({ retry: true, force: this.snap.accounts === undefined });
    if (!useLive.getState().online) throw new Error(message);
  }

  private needNewDatabase(): void {
    if (this.snap.accounts === undefined) throw new Error(OLD_DATABASE);
  }

  /**
   * For src/live/actions: calls one server function that saves a paper, then refreshes. The id is made
   * here and is the same when the person tries again after a lost answer.
   */
  async post<T>(what: string, typed: object, send: (api: Api, id: string, snapshot: Snapshot) => Promise<T>): Promise<{ id: string; answer: T }> {
    await this.needInternet('No internet. This is saved only on the server; try again when it is back.');
    const stuck = waiting(useOutbox.getState().items).find((i) => i.error && (i.kind === 'party' || i.kind === 'design'));
    if (stuck) throw new Error(`First correct this: ${stuck.error}`);
    return this.direct(what, typed, (id) => send(this.api, id, this.snap));
  }

  /** For src/live/actions: a question to the server that changes nothing. */
  query<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.api.call<T>(fn, args);
  }

  /** The open shift the cash goes through: this counter's own, or that of the counter chosen in the office. */
  openShift(deviceId: string | undefined): string | undefined {
    if (this.snap.device) return useData.getState().shifts.find((s) => !s.closedAt)?.id;
    return this.snap.shifts.find((s) => s.device_id === deviceId && !s.closed_at)?.id;
  }

  /** Only the server knows the number of a return and what was already returned at another counter. */
  async takeReturn(input: TakeReturn): Promise<{ ret: SalesReturn; note?: CreditNote }> {
    await this.needInternet('No internet. A return is saved only on the server; try again when it is back.');
    this.needNewDatabase();
    if (waiting(useOutbox.getState().items).some((i) => i.kind === 'bill' && i.bill.id === input.billId)) {
      throw new Error('This bill has not reached the server yet. Try again when it has.');
    }
    const shift = this.openShift(input.deviceId);
    if (input.settle === 'cash' && !shift) throw new Error('Open the shift first: this cash goes through the counter drawer');
    const { id, answer: no } = await this.direct('return', input, (id) =>
      this.api.call<string>('post_return', {
        p: {
          id, business_id: this.snap.business.id, bill_id: input.billId, reason: input.reason, settle: input.settle, staff_id: input.staffId,
          device_id: input.deviceId ?? null, shift_id: this.snap.device || input.settle === 'cash' ? (shift ?? null) : null,
          lines: input.lines.map((l) => ({ line_no: l.billLine + 1, qty: l.qty, damaged: l.damaged })),
        },
      }));
    const { salesReturns, creditNotes } = useData.getState();
    const ret = salesReturns.find((r) => r.id === id);
    if (!ret) throw new Error(`Return ${no} is saved. Open it from the list below when the internet is back.`);
    const note = creditNotes.find((n) => n.returnId === id);
    return note ? { ret, note } : { ret };
  }

  /** Udhaar paid back. Two counters could otherwise both take the same money, so only with internet. */
  async takeMoney(input: TakeMoney): Promise<void> {
    await this.needInternet('No internet. Money received is saved only on the server; try again when it is back.');
    this.needNewDatabase();
    const shift = this.openShift(input.deviceId);
    if (input.how === 'cash' && !shift) throw new Error('Open the shift first: this cash goes through the counter drawer');
    // Bills on udhaar that still wait here are not in the balance of the server yet.
    if (waiting(useOutbox.getState().items).some((i) => i.kind === 'bill' && i.bill.customerId === input.partyId)) {
      throw new Error('A bill of this customer has not reached the server yet. Tap the sign at the top to see why.');
    }
    await this.direct('money', input, (id) =>
      this.api.call('save_money', {
        p: {
          id, business_id: this.snap.business.id, kind: 'customer_payment', party_id: input.partyId, amount: input.amount, staff_id: input.staffId,
          pay: { how: input.how, reference: input.reference.trim() || null, shift_id: input.how === 'cash' ? shift : null },
        },
      }));
  }

  /** Bills of other counters and old ones, which this device does not hold. */
  async findBills(query: string, batchId?: string): Promise<{ bills: Bill[]; returns: SalesReturn[] }> {
    this.needNewDatabase();
    return readFound(await this.api.call<FoundBills>('find_bills', { p_query: query, p_batch: batchId ?? null }), this.snap);
  }

  async statement(partyId: string): Promise<StatementRow[]> {
    const rows = await this.api.call<{ id: string; at: string; net: number; balance: number; text: string }[]>('party_statement', { p_party: partyId });
    return rows.map((r) => ({ id: r.id, at: r.at, text: r.text, debit: Math.max(0, r.net), credit: Math.max(0, -r.net), balance: r.balance }));
  }

  /** The details typed in "Parties and udhaar". The server lets only the owner or a manager change them. */
  async changeParty(p: Party): Promise<void> {
    await this.needInternet('No internet, so nothing was changed.');
    await this.change((api) => api.update('parties', p.id, {
      name: p.name.trim(), mobile: p.mobile ?? null, gstin: p.gstin ?? null, address: p.address ?? null, credit_limit: p.creditLimit ?? 0, credit_days: p.creditDays ?? 0,
      price_list: p.priceList ?? 'retail', broker_id: p.brokerId || null, ...(p.gstin || p.stateCode ? { state_code: p.gstin?.slice(0, 2) ?? p.stateCode } : {}),
    }).catch((e: unknown) => {
      throw duplicate(e, 'parties_mobile') ? new Error('This mobile number is already in the list') : e;
    }));
  }

  /** The lot number comes from the server, so stock is received only with internet. */
  async receivePurchase(input: ReceiveInput): Promise<{ lotNo: number }> {
    await this.needInternet('No internet. The delivery stays typed here; save it when the internet is back.');
    const stuck = waiting(useOutbox.getState().items).find((i) => i.kind === 'party' || i.kind === 'design');
    if (stuck) throw new Error(`First correct this: ${stuck.error ?? 'a design or vendor is still being sent'}`);
    const { answer: lotNo } = await this.direct('lot', input, (id) => this.api.call<number>('receive_purchase', {
      p: {
        id, business_id: this.snap.business.id, location_id: useData.getState().settings.locationId, kind: input.kind, vendor_id: input.vendorId ?? null,
        vendor_bill_no: input.vendorBillNo ?? null, received_on: input.receivedOn, freight: input.freight, packing: input.packing, other_charges: input.otherCharges,
        gst: input.gst ?? 0,
        lines: input.lines.map((l) => ({
          design_id: l.designId, size: l.size, colour: l.colour, qty: l.qty, unit_cost: l.unitCost, list_price: l.listPrice, mrp: l.mrp, floor_price: l.floorPrice,
        })),
      },
    }));
    return { lotNo };
  }

  /** A change by the owner that is saved at once or refused. */
  async change(action: (api: Api, snapshot: Snapshot) => Promise<void>): Promise<void> {
    await action(this.api, this.snap);
    await this.sync({ force: true });
  }

  /** Gives up a design or party the server refuses. Bills, cash and shifts are never given up. */
  discard(key: string): void {
    useOutbox.setState((s) => ({ items: s.items.filter((i) => !(i.key === key && i.error && (i.kind === 'design' || i.kind === 'party'))) }));
    this.show();
  }
}

type Actions = Pick<
  DataState,
  | 'saveBill' | 'openShift' | 'closeShift' | 'addCashMovement' | 'saveParty' | 'saveDesign' | 'cancelBill' | 'saveReturn' | 'saveCount' | 'correctLot' | 'recordMoney'
  | 'postVoucher' | 'addMovements' | 'startShop' | 'saveLocation' | 'saveStaff' | 'saveSettings' | 'receivePurchase' | 'resetDemo'
>;
let base: Actions | null = null;

/**
 * The screens keep calling the same store actions. Here those that are connected also go to the
 * outbox, and all others refuse, so nothing typed can look saved when it is not.
 */
function installActions(engine: Engine, snapshot: Snapshot): void {
  base ??= useData.getState();
  const local = base;
  const counter = snapshot.device !== null;
  const refuse = (): never => {
    throw new Error(NOT_YET);
  };
  const onlyAt = (ok: boolean, message: string) => {
    if (!ok) throw new Error(message);
    if (!engine.outboxIsMine()) throw new Error('This browser still holds unsent papers of another counter. Send those first.');
  };
  /** On the screen only when it is also safely in the outbox. */
  const both = <T>(work: () => T, queue: (result: T) => void): T => {
    const before = useData.getState();
    const result = work();
    try {
      queue(result);
    } catch {
      useData.setState(before);
      throw new Error('This device is out of storage space, so nothing was saved.');
    }
    void engine.sync();
    return result;
  };
  const AT_COUNTER = 'Only a counter can do this';
  useData.setState({
    saveBill: (input) => {
      onlyAt(counter, AT_COUNTER);
      // Offline, the same note could be spent at two counters.
      if (!useLive.getState().online && input.payments.some((p) => p.mode === 'credit_note' || p.mode === 'loyalty')) {
        throw new Error('No internet. A credit note and points are checked on the server, so take another payment or wait.');
      }
      return both(() => local.saveBill(input), (bill) => enqueue({ kind: 'bill', bill }));
    },
    openShift: (staffId, float) => {
      onlyAt(counter, AT_COUNTER);
      return both(() => local.openShift(staffId, float), (shift) => enqueue({ kind: 'shift_open', shift }));
    },
    closeShift: (staffId, notes, coins) => {
      onlyAt(counter, AT_COUNTER);
      const open = useData.getState().shifts.find((s) => !s.closedAt);
      return both(() => local.closeShift(staffId, notes, coins), () => {
        const shift = useData.getState().shifts.find((s) => s.id === open?.id);
        if (shift) enqueue({ kind: 'shift_close', shift });
      });
    },
    addCashMovement: (kind, amount, reason, staffId) => {
      onlyAt(counter, AT_COUNTER);
      const limit = useLive.getState().snapshot?.business.settings.cash_out_limit ?? 200_000;
      if (kind === 'out' && amount > limit) throw new Error(`A counter can take out at most ${formatINR(limit, true)} at a time. The owner can raise this in Settings.`);
      both(() => local.addCashMovement(kind, amount, reason, staffId), () => enqueue({ kind: 'cash', move: useData.getState().cashMovements[0]! }));
    },
    saveParty: (party, staffId) => {
      onlyAt(!party.id, NOT_YET);
      if (counter && party.kind !== 'customer') throw new Error('Vendors are added from the owner\'s or a manager\'s own login');
      return both(() => local.saveParty(party, staffId), (saved) => enqueue({ kind: 'party', party: saved }));
    },
    saveDesign: (design, staffId) => {
      onlyAt(!counter, 'Designs are changed from the owner\'s or a manager\'s own login');
      both(() => local.saveDesign(design, staffId), () => enqueue({ kind: 'design', design }));
    },
    cancelBill: refuse, saveReturn: refuse, saveCount: refuse, correctLot: refuse, recordMoney: refuse, postVoucher: refuse, addMovements: refuse, startShop: refuse,
    saveLocation: refuse, saveStaff: refuse, saveSettings: refuse, receivePurchase: refuse, resetDemo: refuse,
  });
  useApprovals.setState({
    add: (r) => {
      useApprovals.setState((s) => ({ requests: [r, ...s.requests].slice(0, 200) }));
      void engine.ask(r);
    },
    decide: (id, status, decided) => void engine.decide(id, status, decided),
  });
}
