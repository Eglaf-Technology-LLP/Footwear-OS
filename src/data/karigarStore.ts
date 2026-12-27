import type { AccountId, Voucher, VoucherLine } from '../domain/ledger';
import { formatINR, type Paise } from '../domain/money';
import { nowIso, uid } from '../lib/util';
import {
  isDay, jobProgress, materialPools, planReceipt, takeValue,
  type Job, type JobLine, type JobReceipt, type Material, type MaterialMove, type Milli, type ReceiveJobInput,
} from './karigar';
import { books, checkPay, commitModule, joinCorrections, payFields, payText, requireSenior, sideBalance, type Pay } from './moneyRules';
import { createModuleStore } from './moduleStore';
import { localDay } from './purchase';
import { useData } from './store';

interface KarigarState {
  materials: Material[];
  moves: MaterialMove[];
  jobs: Job[];
  receipts: JobReceipt[];
}

export const USUAL: Omit<Material, 'id'>[] = [
  { name: 'Leather', unit: 'sq ft' },
  { name: 'Velvet', unit: 'metre' },
  { name: 'Sole', unit: 'pair' },
  { name: 'Thread', unit: 'roll' },
  { name: 'Beads', unit: 'gram' },
];

export const useKarigar = createModuleStore<KarigarState>('karigar', () => ({ materials: [], moves: [], jobs: [], receipts: [] }));

const get = () => useKarigar.getState();
const commit = (patch: Partial<KarigarState>) => commitModule(useKarigar, patch);
const materialName = (id: string) => get().materials.find((m) => m.id === id)?.name ?? 'Material';
const audit = (text: string, staffId: string, amount?: Paise) => useData.getState().log('module', text, staffId, amount);

function karigar(id: string) {
  const p = useData.getState().parties.find((x) => x.id === id && x.kind === 'karigar');
  if (!p) throw new Error('Choose the karigar');
  return p;
}

function openJob(jobId: string): Job {
  const job = get().jobs.find((j) => j.id === jobId);
  if (!job) throw new Error('Job not found');
  if (job.closedAt) throw new Error('This job is closed');
  return job;
}

/** Wages we owe and advance still with the karigar, both as positive numbers in the normal case. */
export function karigarMoney(karigarId: string, vouchers = books()): { wages: Paise; advance: Paise; net: Paise } {
  const wages = 0 - sideBalance(vouchers, 'creditors', karigarId);
  const advance = sideBalance(vouchers, 'karigar_advance', karigarId);
  return { wages, advance, net: wages - advance };
}

/** Lots a karigar made from our material, by purchase: their wage is what goes back if a pair is returned. */
export function receiptOfPurchase(purchaseId: string): { receipt: JobReceipt; job: Job } | undefined {
  const receipt = get().receipts.find((r) => r.purchaseId === purchaseId);
  const job = receipt && get().jobs.find((j) => j.id === receipt.jobId);
  return receipt && job ? { receipt, job } : undefined;
}

/** The books with our own material taken out of each karigar lot: what statements and bills show. */
export function partyBooks(vouchers: readonly Voucher[] = books(), receipts: readonly JobReceipt[] = get().receipts): Voucher[] {
  return joinCorrections(vouchers, correctionVouchers(receipts));
}

function correctionVouchers(receipts: readonly JobReceipt[]): Set<string> {
  return new Set(receipts.flatMap((r) => (r.voucherId && r.purchaseId ? [r.voucherId] : [])));
}

export function addMaterial(input: { name: string; unit: string }, staffId: string): Material {
  requireSenior(staffId, 'add material');
  const name = input.name.trim();
  const unit = input.unit.trim();
  if (!name || !unit) throw new Error('Enter the name and the unit');
  if (get().materials.some((m) => m.name.toLowerCase() === name.toLowerCase())) throw new Error(`${name} is already in the list`);
  const material = { id: uid(), name, unit };
  commit({ materials: [...get().materials, material] });
  return material;
}

/** Names of the usual materials, with no quantity, so a new shop does not have to type them. */
export function addUsualMaterials(staffId: string): void {
  for (const m of USUAL) if (!get().materials.some((x) => x.name.toLowerCase() === m.name.toLowerCase())) addMaterial(m, staffId);
}

export interface BuyMaterialInput {
  lines: { materialId: string; qty: Milli; cost: Paise }[];
  /** later = on the vendor's account; old = we had it before starting here; otherwise paid now. */
  payment: 'later' | 'old' | Pay;
  vendorId?: string;
  billNo?: string;
  gst: Paise;
  staffId: string;
}

export function buyMaterial(input: BuyMaterialInput): void {
  requireSenior(input.staffId, 'buy material');
  const data = useData.getState();
  if (input.lines.length === 0) throw new Error('Enter what was bought');
  for (const l of input.lines) {
    if (!get().materials.some((m) => m.id === l.materialId)) throw new Error('Choose the material');
    if (!Number.isSafeInteger(l.qty) || l.qty <= 0) throw new Error(`${materialName(l.materialId)}: enter the quantity`);
    if (!Number.isSafeInteger(l.cost) || l.cost <= 0) throw new Error(`${materialName(l.materialId)}: enter the cost`);
  }
  if (!Number.isSafeInteger(input.gst) || input.gst < 0) throw new Error('GST is not a valid amount');
  if (data.settings.composition && input.gst > 0) throw new Error('A composition shop cannot claim GST back: add it to the cost');
  const vendor = data.parties.find((p) => p.id === input.vendorId);
  const goods = input.lines.reduce((a, l) => a + l.cost, 0);
  const total = goods + input.gst;
  if (!vendor && input.payment === 'later') throw new Error('Choose the vendor to pay later');
  if (!vendor && input.gst > 0) throw new Error('Choose the vendor: GST is claimed on their bill');
  if (typeof input.payment === 'object') checkPay(input.payment, 'out', total);

  const id = uid();
  const at = nowIso();
  const billNo = input.billNo?.trim();
  const what = input.lines.map((l) => materialName(l.materialId)).join(', ');
  const text = `Material: ${what}${billNo ? `, bill ${billNo}` : ''}`;
  commit({
    moves: [...get().moves, ...input.lines.map((l): MaterialMove => ({ id: uid(), at, materialId: l.materialId, kind: 'buy', qty: l.qty, value: l.cost, refId: id, by: input.staffId }))],
  });
  if (input.payment === 'old') {
    data.postVoucher({ kind: 'journal', text: `Material we already had: ${what}`, refId: id, staffId: input.staffId, lines: [{ account: 'karigar_advance', amount: goods }, { account: 'capital', amount: -goods }] });
  } else if (vendor) {
    data.postVoucher({
      kind: 'purchase', text, refId: id, staffId: input.staffId,
      lines: [
        { account: 'karigar_advance', amount: goods },
        ...(input.gst ? [{ account: 'gst_input', amount: input.gst } as VoucherLine] : []),
        { account: 'creditors', amount: -total, partyId: vendor.id },
      ],
    });
    if (typeof input.payment === 'object') {
      data.recordMoney({ direction: 'out', ...payFields(input.payment), amount: total, account: 'creditors', partyId: vendor.id, text: `Paid ${vendor.name}: ${payText(input.payment)}`, staffId: input.staffId, refId: id });
    }
  } else if (typeof input.payment === 'object') {
    data.recordMoney({ direction: 'out', ...payFields(input.payment), amount: total, account: 'karigar_advance', text: `${text} (${payText(input.payment)})`, staffId: input.staffId, refId: id });
  }
  audit(`${text} bought`, input.staffId, total);
}

/** The store is counted: the difference is a loss, or a find at the average cost. */
export function correctMaterial(materialId: string, counted: Milli, reason: string, staffId: string): void {
  requireSenior(staffId, 'correct material');
  if (!Number.isSafeInteger(counted) || counted < 0) throw new Error('Enter the quantity counted');
  if (reason.trim().length < 3) throw new Error('Give a reason');
  const pool = materialPools(get().moves).get(materialId) ?? { qty: 0, value: 0 };
  const delta = counted - pool.qty;
  const name = materialName(materialId);
  if (delta === 0) throw new Error('The quantity is the same');
  if (delta > 0 && pool.qty <= 0) throw new Error('There is none in the store. Enter it with Buy material, so that it has a cost.');
  const value = delta < 0 ? -takeValue(pool, -delta, name) : Math.round((pool.value * delta) / pool.qty);
  const id = uid();
  commit({ moves: [...get().moves, { id, at: nowIso(), materialId, kind: 'count', qty: delta, value, refId: id, by: staffId }] });
  const text = `${name} counted: ${reason.trim()}`;
  if (value !== 0) {
    useData.getState().postVoucher({ kind: 'stock', text, refId: id, staffId, lines: [{ account: 'karigar_advance', amount: value }, { account: 'stock_loss', amount: -value }] });
  }
  audit(text, staffId, value);
}

type Issue = { materialId: string; qty: Milli };

function issueMoves(jobId: string, issue: readonly Issue[], staffId: string): MaterialMove[] {
  const pools = materialPools(get().moves);
  const rows = issue.filter((i) => i.qty !== 0);
  if (new Set(rows.map((r) => r.materialId)).size !== rows.length) throw new Error('A material is entered twice');
  const at = nowIso();
  return rows.flatMap((i): MaterialMove[] => {
    const value = takeValue(pools.get(i.materialId), i.qty, materialName(i.materialId));
    const row = { at, materialId: i.materialId, kind: 'issue' as const, refId: jobId, by: staffId };
    return [
      { ...row, id: uid(), qty: -i.qty, value: -value },
      { ...row, id: uid(), jobId, qty: i.qty, value },
    ];
  });
}

export interface NewJobInput {
  karigarId: string;
  lines: Omit<JobLine, 'id'>[];
  dueOn: string;
  note?: string;
  orderId?: string;
  orderNo?: string;
  material: Issue[];
  advance: Paise;
  pay: Pay;
  staffId: string;
}

export function giveJob(input: NewJobInput): Job {
  requireSenior(input.staffId, 'give work to a karigar');
  const k = karigar(input.karigarId);
  const data = useData.getState();
  const lines = input.lines.filter((l) => l.qty !== 0);
  if (lines.length === 0) throw new Error('Enter the pairs to make in each size');
  const keys = new Set<string>();
  for (const l of lines) {
    if (!data.designs.some((d) => d.id === l.designId)) throw new Error('Choose the design');
    if (!l.size.trim()) throw new Error('Every pair needs a size');
    if (!Number.isSafeInteger(l.qty) || l.qty < 0) throw new Error('Pairs must be whole numbers');
    if (!Number.isSafeInteger(l.rate) || l.rate <= 0) throw new Error('Enter the wage per pair');
    const key = `${l.designId}|${l.size.toLowerCase()}|${l.colour.trim().toLowerCase()}`;
    if (keys.has(key)) throw new Error(`Size ${l.size} is entered twice`);
    keys.add(key);
  }
  if (!isDay(input.dueOn)) throw new Error('Enter the due date');
  if (input.dueOn < localDay()) throw new Error('The due date is already over');
  if (input.orderId && get().jobs.some((j) => j.orderId === input.orderId && !j.closedAt)) throw new Error('This order is already with a karigar');
  if (input.advance !== 0) checkPay(input.pay, 'out', input.advance);
  const id = uid();
  const moves = issueMoves(id, input.material, input.staffId);
  const no = Math.max(0, ...get().jobs.map((j) => j.no)) + 1;
  const job: Job = {
    id, no, at: nowIso(), createdBy: input.staffId, karigarId: k.id, dueOn: input.dueOn,
    lines: lines.map((l) => ({ ...l, colour: l.colour.trim(), id: uid() })),
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    ...(input.orderId ? { orderId: input.orderId } : {}),
    ...(input.orderNo ? { orderNo: input.orderNo } : {}),
  };
  commit({ jobs: [job, ...get().jobs], moves: [...get().moves, ...moves] });
  audit(`Job ${no} given to ${k.name}: ${lines.reduce((a, l) => a + l.qty, 0)} pairs`, input.staffId);
  if (input.advance > 0) postAdvance(k.id, input.advance, input.pay, input.staffId, job);
  return job;
}

function postAdvance(karigarId: string, amount: Paise, pay: Pay, staffId: string, job?: Job): void {
  const k = karigar(karigarId);
  useData.getState().recordMoney({
    direction: 'out', ...payFields(pay), amount, account: 'karigar_advance', partyId: k.id, staffId,
    text: `Advance to ${k.name}${job ? `, job ${job.no}` : ''} (${payText(pay)})`, ...(job ? { refId: job.id } : {}),
  });
}

export function giveAdvance(karigarId: string, amount: Paise, pay: Pay, staffId: string): void {
  requireSenior(staffId, 'give an advance');
  karigar(karigarId);
  checkPay(pay, 'out', amount);
  postAdvance(karigarId, amount, pay, staffId);
}

export function issueMaterial(jobId: string, issue: readonly Issue[], staffId: string): void {
  requireSenior(staffId, 'give out material');
  const job = openJob(jobId);
  const moves = issueMoves(jobId, issue, staffId);
  if (moves.length === 0) throw new Error('Enter how much material to give');
  commit({ moves: [...get().moves, ...moves] });
  audit(`More material given for job ${job.no}`, staffId);
}

export function receiveJob(input: ReceiveJobInput, staffId: string): { lotNo?: number; wages: Paise } {
  requireSenior(staffId, 'receive pairs from a karigar');
  const job = openJob(input.jobId);
  const k = karigar(job.karigarId);
  const data = useData.getState();
  const plan = planReceipt(input, job, get().receipts, materialPools(get().moves, job.id), materialName);
  const gst = input.gst ?? 0;
  if (!Number.isSafeInteger(gst) || gst < 0) throw new Error('GST is not a valid amount');
  if (gst > 0 && data.settings.composition) throw new Error('A composition shop cannot claim GST back');
  if (gst > 0 && plan.good === 0) throw new Error('No GST when every pair is rejected');
  const money = karigarMoney(k.id);
  if (!Number.isSafeInteger(input.cutAdvance) || input.cutAdvance < 0) throw new Error('The advance to cut is not a valid amount');
  if (input.cutAdvance > Math.max(0, money.advance)) throw new Error(`${k.name} has only ${formatINR(Math.max(0, money.advance))} of advance`);
  const charged = input.chargeRejected ? plan.correction.filter((l) => l.account === 'creditors').reduce((a, l) => a + l.amount, 0) - plan.materialPerPair * plan.good : 0;
  const owedAfter = money.wages + plan.wages + gst - charged;
  if (input.cutAdvance > Math.max(0, owedAfter)) throw new Error('The advance cut is more than the wages');
  for (const l of plan.receive) if (!data.designs.some((d) => d.id === l.designId)) throw new Error('This design no longer exists');

  const id = uid();
  const at = nowIso();
  const purchase =
    plan.receive.length > 0
      ? data.receivePurchase(
          { kind: 'purchase', vendorId: k.id, vendorBillNo: `Job ${job.no}`, receivedOn: localDay(), freight: 0, packing: 0, otherCharges: 0, ...(gst ? { gst } : {}), lines: plan.receive },
          staffId,
        )
      : undefined;
  const refId = purchase?.id ?? id;
  const voucher =
    plan.correction.length > 0
      ? data.postVoucher({ kind: 'journal', refId, staffId, lines: plan.correction, text: purchase ? `Our material in lot ${purchase.lotNo}, job ${job.no}` : `Material in rejected pairs, job ${job.no}` })
      : undefined;
  if (input.cutAdvance > 0) setOff(k.id, input.cutAdvance, staffId, refId);
  const receipt: JobReceipt = {
    id, jobId: job.id, at, by: staffId, lines: plan.lines, wages: plan.wages,
    ...(purchase ? { purchaseId: purchase.id, lotNo: purchase.lotNo } : {}),
    ...(voucher ? { voucherId: voucher.id } : {}),
    ...(plan.rejected > 0 ? { rejectReason: input.rejectReason!.trim() } : {}),
  };
  commit({
    receipts: [receipt, ...get().receipts],
    moves: [...get().moves, ...plan.moves.map((m): MaterialMove => ({ id: uid(), at, materialId: m.materialId, jobId: job.id, kind: m.kind, qty: -m.qty, value: -m.value, refId: id, by: staffId }))],
    ...(plan.finishes ? { jobs: get().jobs.map((j) => (j.id === job.id ? { ...j, closedAt: at, closedBy: staffId } : j)) } : {}),
  });
  audit(`Job ${job.no}: ${plan.good} pairs received from ${k.name}${plan.rejected ? `, ${plan.rejected} rejected: ${receipt.rejectReason}` : ''}`, staffId, plan.wages);
  return { wages: plan.wages, ...(purchase ? { lotNo: purchase.lotNo } : {}) };
}

/** An advance used up by wages. Both lines carry the karigar, so their balance does not change. */
function setOff(karigarId: string, amount: Paise, staffId: string, refId?: string): void {
  useData.getState().postVoucher({
    kind: 'journal', staffId, text: `Advance of ${formatINR(amount)} cut from wages`, ...(refId ? { refId } : {}),
    lines: [{ account: 'creditors', amount, partyId: karigarId }, { account: 'karigar_advance', amount: -amount, partyId: karigarId }],
  });
}

export interface CloseJobInput {
  jobId: string;
  /** Everything still with the karigar must be either back in the store or lost. */
  returned: Issue[];
  chargeLost: boolean;
  reason: string;
  staffId: string;
}

export function closeJob(input: CloseJobInput): void {
  requireSenior(input.staffId, 'close a job');
  const job = openJob(input.jobId);
  const progress = jobProgress(job, get().receipts);
  const pools = [...materialPools(get().moves, job.id)].filter(([, p]) => p.qty > 0);
  const at = nowIso();
  const moves: MaterialMove[] = [];
  let lost = 0;
  for (const [materialId, pool] of pools) {
    const back = input.returned.find((r) => r.materialId === materialId)?.qty ?? 0;
    const value = takeValue(pool, back, materialName(materialId));
    const row = { at, materialId, refId: job.id, by: input.staffId };
    if (back > 0) {
      moves.push({ ...row, id: uid(), jobId: job.id, kind: 'returned', qty: -back, value: -value });
      moves.push({ ...row, id: uid(), kind: 'returned', qty: back, value });
    }
    if (pool.qty > back) {
      moves.push({ ...row, id: uid(), jobId: job.id, kind: 'lost', qty: back - pool.qty, value: value - pool.value });
      lost += pool.value - value;
    }
  }
  const lostAny = moves.some((m) => m.kind === 'lost');
  if ((progress.pending > 0 || lostAny) && input.reason.trim().length < 3) throw new Error('Give a reason: pairs are pending or material is missing');
  commit({
    moves: [...get().moves, ...moves],
    jobs: get().jobs.map((j) => (j.id === job.id ? { ...j, closedAt: at, closedBy: input.staffId, ...(input.reason.trim() ? { closeReason: input.reason.trim() } : {}) } : j)),
  });
  if (lost > 0) {
    useData.getState().postVoucher({
      kind: 'journal', refId: job.id, staffId: input.staffId, text: `Material not returned, job ${job.no}${input.chargeLost ? ', cut from wages' : ''}`,
      lines: [input.chargeLost ? { account: 'creditors', amount: lost, partyId: job.karigarId } : { account: 'stock_loss', amount: lost }, { account: 'karigar_advance', amount: -lost }],
    });
  }
  audit(`Job ${job.no} closed${progress.pending ? ` with ${progress.pending} pairs not made` : ''}${input.reason.trim() ? `: ${input.reason.trim()}` : ''}`, input.staffId, lost ? -lost : undefined);
}

export interface SettleInput {
  karigarId: string;
  amount: Paise;
  pay: Pay;
  /** Everything ends here: no open jobs, and the balance becomes zero. */
  final: boolean;
  staffId: string;
}

/** Cuts advances from wages first, then pays what is left, or takes back what the karigar owes. */
export function settleKarigar(input: SettleInput): void {
  requireSenior(input.staffId, 'pay a karigar');
  const k = karigar(input.karigarId);
  const { wages, advance, net } = karigarMoney(k.id);
  const cut = Math.max(0, Math.min(wages, advance));
  const due = Math.abs(net);
  if (!Number.isSafeInteger(input.amount) || input.amount < 0) throw new Error('Enter an amount');
  if (input.amount > due) throw new Error(net >= 0 ? `Only ${formatINR(due)} is owed after the advance` : `${k.name} owes only ${formatINR(due)}`);
  if (input.final) {
    const open = get().jobs.filter((j) => j.karigarId === k.id && !j.closedAt);
    if (open.length > 0) throw new Error(`Close job ${open.map((j) => j.no).join(', ')} first: pairs or material are still with ${k.name}`);
    if (input.amount !== due) throw new Error(`A final settlement must be the full ${formatINR(due)}`);
  }
  if (input.amount > 0) checkPay(input.pay, net > 0 ? 'out' : 'in', input.amount);
  if (input.amount === 0 && cut === 0 && !input.final) throw new Error('Enter an amount');
  const data = useData.getState();
  if (cut > 0) setOff(k.id, cut, input.staffId);
  const word = input.final ? 'Final settlement with' : net > 0 ? 'Wages paid to' : 'Money back from';
  const money = (direction: 'in' | 'out', account: AccountId, amount: Paise) =>
    amount > 0 &&
    data.recordMoney({ direction, ...payFields(input.pay), amount, account, partyId: k.id, staffId: input.staffId, text: `${word} ${k.name} (${payText(input.pay)})` });
  if (net > 0) {
    money('out', 'creditors', input.amount);
  } else {
    const fromAdvance = Math.min(input.amount, Math.max(0, advance - cut));
    money('in', 'karigar_advance', fromAdvance);
    money('in', 'creditors', input.amount - fromAdvance);
  }
  audit(`${word} ${k.name}`, input.staffId, input.amount);
}
