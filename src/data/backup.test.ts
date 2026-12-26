import { beforeEach, describe, expect, it } from 'vitest';
import { DATA_KEY, backupReminder, billsLost, checkBackup, checksum, makeBackup, prepareRestore, readShopKeys, writeShopKeys } from './backup';
import { exportLists } from './exportLists';
import { useData } from './store';
import { sellForTest } from './testShop';

/** localStorage with a size limit, as the browser has. */
class FakeStorage {
  map = new Map<string, string>();
  constructor(public limit = Infinity) {}
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  setItem(k: string, v: string) {
    const others = [...this.map].filter(([x]) => x !== k).reduce((a, [x, y]) => a + x.length + y.length, 0);
    if (others + k.length + v.length > this.limit) throw new Error('QuotaExceededError');
    this.map.set(k, v);
  }
}

const s = () => useData.getState();
const VERSION = 3;
/** The browser's storage with the shop as it is now. */
function device(): FakeStorage {
  const st = new FakeStorage();
  st.setItem(DATA_KEY, JSON.stringify({ state: s(), version: VERSION }));
  st.setItem('fos-counter-v1', JSON.stringify({ state: { activeStaffId: 'st-owner', lines: [] }, version: 1 }));
  st.setItem('fos-orders-v1', JSON.stringify({ state: { orders: [1] }, version: 1 }));
  st.setItem('fos-pin-tries', '{"wrong":4,"until":0}');
  st.setItem('theme', 'dark');
  return st;
}
/** A file whose shop data was changed and then signed again, as a broken export would be. */
function altered(change: (state: Record<string, unknown>) => void): string {
  const file = makeBackup(device());
  const part = JSON.parse(file.data[DATA_KEY]!) as { state: Record<string, unknown> };
  change(part.state);
  file.data[DATA_KEY] = JSON.stringify(part);
  return JSON.stringify({ ...file, checksum: checksum(file.data, file.createdAt) });
}
const errorOf = (text: string) => {
  const r = checkBackup(text, VERSION);
  return r.ok ? '' : r.error;
};

beforeEach(() => {
  s().resetDemo();
  s().openShift('st-priya', 100_000);
});

describe('backup file', () => {
  it('holds every shop part, unknown modules too, and nothing else', () => {
    const file = makeBackup(device());
    expect(Object.keys(file.data).sort()).toEqual(['fos-counter-v1', DATA_KEY, 'fos-orders-v1']);
    sellForTest({ batchId: 'b-AC-901-Free-L9' });
    const r = checkBackup(JSON.stringify(makeBackup(device())), VERSION);
    expect(r).toMatchObject({ ok: true, summary: { business: 'Demo Footwear', bills: 1, staff: 4, designs: 8 } });
  });

  it('refuses a damaged, foreign or newer file', () => {
    const text = JSON.stringify(makeBackup(device()));
    expect(errorOf(text.slice(0, -40))).toMatch(/damaged or is not a backup/);
    expect(errorOf(text.replace('Demo Footwear', 'Demo Footweer'))).toMatch(/damaged or was changed/);
    expect(errorOf('{"bills":[]}')).toMatch(/not a Footwear OS backup/);
    expect(errorOf('null')).toMatch(/not a Footwear OS backup/);
    expect(errorOf(text.replace('"version":1,"createdAt"', '"version":2,"createdAt"'))).toMatch(/newer version/);
    const r = checkBackup(text, VERSION - 1);
    expect(r.ok ? '' : r.error).toMatch(/newer version/);
    const foreign = makeBackup(device());
    foreign.data.other = '{"state":{}}';
    expect(errorOf(JSON.stringify({ ...foreign, checksum: checksum(foreign.data, foreign.createdAt) }))).toMatch(/does not belong/);
  });

  it('refuses data that would break the shop', () => {
    expect(errorOf(altered((x) => delete x.bills))).toMatch(/list of bills is missing/);
    expect(errorOf(altered((x) => (x.staff = [])))).toMatch(/no owner/);
    expect(errorOf(altered((x) => (x.vouchers = [{ id: 'a', at: '2026-12-01', lines: [{ amount: 5 }] }])))).toMatch(/does not balance/);
    expect(errorOf(altered((x) => (x.bills = [{ id: 'a' }])))).toMatch(/a bill is broken/);
    expect(errorOf(altered(() => undefined))).toBe('');
  });
});

describe('restore', () => {
  it('brings the old data back, logs everyone out and never reuses a bill number', () => {
    sellForTest({ batchId: 'b-AC-901-Free-L9' });
    const file = makeBackup(device());
    const second = sellForTest({ batchId: 'b-AC-901-Free-L9' });
    const st = device();
    st.setItem('fos-new-v1', '{"state":{}}');
    const now = readShopKeys(st);
    expect(billsLost(now, file)).toBe(1);
    writeShopKeys(st, prepareRestore(file, now, 'st-owner', 'Backup restored'));
    const back = (JSON.parse(st.getItem(DATA_KEY)!) as { state: ReturnType<typeof s> }).state;
    expect(back.bills).toHaveLength(1);
    expect(back.billSeq[second.fy]).toBe(2);
    expect(back.audit[0]!.text).toBe('Backup restored');
    expect(JSON.parse(st.getItem('fos-counter-v1')!).state.activeStaffId).toBeNull();
    expect(st.getItem('fos-new-v1')).toBeNull(); // made after the backup
    expect(st.getItem('theme')).toBe('dark');
    expect(st.getItem('fos-pin-tries')).toContain('4');
  });

  it('keeps the numbers of the file when it is another shop', () => {
    const file = makeBackup(device());
    sellForTest({ batchId: 'b-AC-901-Free-L9' });
    s().saveSettings({ live: true }, 'st-owner');
    const next = prepareRestore(file, readShopKeys(device()), 'st-owner', 'x');
    expect((JSON.parse(next[DATA_KEY]!) as { state: { billSeq: object } }).state.billSeq).toEqual({});
  });

  it('changes nothing when the browser has no room', () => {
    const st = device();
    const before = new Map(st.map);
    st.limit = [...st.map].reduce((a, [k, v]) => a + k.length + v.length, 0) + 10;
    expect(() => writeShopKeys(st, { 'fos-a-v1': 'x', 'fos-b-v1': 'y'.repeat(st.limit) })).toThrow(/enough space/);
    expect(new Map([...st.map].sort())).toEqual(new Map([...before].sort()));
  });
});

it('reminds after seven days', () => {
  const now = new Date('2026-12-27T10:00:00Z');
  expect(backupReminder(null, now)).toMatch(/No backup/);
  expect(backupReminder('2026-12-20T10:00:00Z', now)).toBeNull();
  expect(backupReminder('2026-12-19T09:00:00Z', now)).toMatch(/8 days old/);
});

it('exports lists without PINs, every row as long as its heading', () => {
  const bill = sellForTest({ batchId: 'b-AC-901-Free-L9', qty: 2 });
  s().saveReturn({ billId: bill.id, lines: [{ billLine: 0, qty: 1, damaged: false }], reason: 'Not needed', settle: 'cash', staffId: 'st-owner' });
  for (const list of exportLists(s())) {
    const rows = list.rows();
    expect(rows.length, list.id).toBeGreaterThan(1);
    for (const r of rows) expect(r.length, list.id).toBe(rows[0]!.length);
    if (list.id === 'staff') expect(JSON.stringify(rows)).not.toMatch(/1111|2222/);
  }
});
