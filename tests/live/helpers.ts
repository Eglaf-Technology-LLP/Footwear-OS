/** A live shop for the tests of one module: owner, one counter with Priya (PIN 3333), one design in stock. */
import { vi } from 'vitest';
import { buildLookups, computeCart, newLine } from '../../src/data/cart';
import { useCounter, useData } from '../../src/data/store';
import type { Bill, Payment } from '../../src/data/types';
import { readAnswer, ServerError, type Api } from '../../src/live/api';
import { Engine, useLive, type Saved } from '../../src/live/engine';
import { useOutbox, waiting } from '../../src/live/outbox';
import { FakeSupabase, type Login, type Row } from './server';

export class LiveShop {
  network: 'on' | 'off' = 'on';
  /** Server functions that save, but whose answer is lost. */
  readonly lose = new Set<string>();
  private readonly caches = new Map<string, Saved>();
  private constructor(readonly server: FakeSupabase, readonly owner: Login, readonly device: Login) {}

  static async start(lastMigration?: string): Promise<LiveShop> {
    const server = await FakeSupabase.open(lastMigration);
    const shop = new LiveShop(server, await server.addLogin(), await server.addLogin(true));
    readAnswer(await server.rpc(shop.owner, 'create_business', { p_name: 'Mojdi House', p_legal_name: 'Mojdi LLP', p_state_code: '27', p_gstin: '27ABCDE1234F1Z0', p_owner_name: 'Asha' }));
    const engine = await shop.open(shop.owner);
    await engine.change(async (api, s) => {
      const id = await api.insertForId('staff', { business_id: s.business.id, name: 'Priya', role: 'salesperson', max_discount_percent: 10, active: true });
      await api.call('set_staff_pin', { p_staff: id, p_pin: '3333' });
      await api.insert('business_members', { business_id: s.business.id, user_id: shop.device.id, role: 'device' });
      await api.insert('devices', { business_id: s.business.id, location_id: s.locations[0]!.id, name: 'Front', series_prefix: 'S1C1', approved: true, auth_user_id: shop.device.id });
    });
    useData.getState().saveDesign({
      id: crypto.randomUUID(), designNo: 'MJ-101', name: 'Velvet mojdi', category: 'mojdi', occasion: 'wedding', style: 'mojdi', colourHex: '#7f1d1d', accentHex: '#fde68a',
      taxClass: 'footwear', hsn: '6405', searchTerms: '',
    }, useCounter.getState().activeStaffId!);
    await engine.receivePurchase({
      kind: 'opening', receivedOn: '2026-01-05', freight: 0, packing: 0, otherCharges: 0,
      lines: ['7', '8'].map((size) => ({ designId: useData.getState().designs[0]!.id, size, colour: 'Maroon', qty: 10, unitCost: 60_000, listPrice: 100_000, mrp: 120_000, floorPrice: 80_000 })),
    });
    return shop;
  }

  /** Opens the app on one device as this login. The outbox is one per test file, so send it before changing device. */
  async open(login: Login, ...routes: string[]): Promise<Engine> {
    const engine = new Engine(this.api(login), {
      load: async () => structuredClone(this.caches.get(login.id)),
      save: async (s) => void this.caches.set(login.id, structuredClone(s)),
    });
    useLive.setState({ phase: 'starting', snapshot: null, modules: {} });
    await engine.start(login.id, login.is_anonymous);
    await engine.sync();
    for (const r of routes) await engine.want(r);
    return engine;
  }

  /** Give a function of src/live/actions this engine: vi.spyOn(account, 'theEngine').mockReturnValue(engine). */
  api(login: Login): Api {
    const go = async (work: () => Promise<Parameters<typeof readAnswer>[0]>) =>
      readAnswer(this.network === 'off' ? { data: null, error: { message: 'fetch failed' }, status: 0 } : await work());
    return {
      call: async <T,>(fn: string, args: Row = {}) => {
        const answer = (await go(() => this.server.rpc(login, fn, args))) as T;
        if (this.lose.delete(fn)) throw new ServerError('No internet', '', false);
        return answer;
      },
      insert: async (table, row) => void (await go(() => this.server.insert(login, table, row, null))),
      insertForId: async (table, row) => ((await go(() => this.server.insert(login, table, row, 'id'))) as { id: string }[])[0]!.id,
      update: async (table, id, patch) => {
        if (((await go(() => this.server.update(login, table, id, patch))) as unknown[]).length === 0) throw new ServerError('nothing changed', '42501', true);
      },
      remove: async (table, match) => void (await go(() => this.server.remove(login, table, match))),
    };
  }

  async sql<T = number>(text: string, params: unknown[] = []): Promise<T> {
    return (await this.server.db.query<{ v: T }>(text, params)).rows[0]!.v;
  }
  /** The books must balance after everything. */
  booksDifference(): Promise<number> {
    return this.sql('select coalesce(sum(amount), 0)::int as v from public.book_lines');
  }
}

export const unsent = () => waiting(useOutbox.getState().items);
export const person = (name: string) => useData.getState().staff.find((s) => s.name === name)!;

/** One pair sold at the counter by Priya. The shift must be open. */
export function sellOne(size: string, options: { customerId?: string; mobile?: string; payments?: (total: number) => Payment[] } = {}): Bill {
  const s = useData.getState();
  const variant = s.variants.find((v) => v.size === size)!;
  const line = newLine(s.batches.find((b) => b.variantId === variant.id)!, variant, person('Priya').id, true);
  const r = computeCart([line], buildLookups(s), s.settings, 0);
  const x = r.lines[0]!;
  return s.saveBill({
    shiftId: s.shifts.find((y) => !y.closedAt)!.id, createdBy: line.salespersonId, channel: 'retail', priceMode: s.settings.priceMode, docType: r.docType,
    ...(options.mobile ? { customerMobile: options.mobile } : {}), ...(options.customerId ? { customerId: options.customerId } : {}),
    lines: [{
      variantId: line.variantId, batchId: line.batchId, qty: 1, listPrice: line.listPrice, unitPrice: line.unitPrice, mrp: line.mrp, landedCost: line.landedCost,
      floorPrice: line.floorPrice, billDiscountShare: x.billDiscountShare, rate: x.rate, taxable: x.taxable, tax: x.tax, gross: x.gross, salespersonId: line.salespersonId,
    }],
    listTotal: r.listTotal, lineDiscount: r.lineDiscount, billDiscount: r.billDiscount, taxable: r.taxable, tax: r.tax, cgst: r.cgst, sgst: r.sgst, igst: r.igst,
    byRate: r.byRate, roundOff: r.roundOff, total: r.total, profit: r.profit, payments: options.payments?.(r.total) ?? [{ mode: 'cash', amount: r.total }],
  });
}
export { vi };
