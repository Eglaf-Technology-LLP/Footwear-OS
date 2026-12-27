import { materialPools, type ReceiveJobInput } from '../../data/karigar';
import { USUAL, useKarigar, type BuyMaterialInput, type CloseJobInput, type NewJobInput, type SettleInput } from '../../data/karigarStore';
import type { Pay } from '../../data/moneyRules';
import { useData } from '../../data/store';
import type { Paise } from '../../domain/money';
import { ServerError } from '../api';
import { payOf, post, second, sentBefore } from './orderWork';

type NoStaff<T> = Omit<T, 'staffId'>;
const get = () => useKarigar.getState();
const materials = (rows: readonly { materialId: string; qty: number }[]) => rows.filter((r) => r.qty !== 0).map((r) => ({ material_id: r.materialId, qty: r.qty }));

export async function addMaterial(input: { name: string; unit: string }): Promise<void> {
  const row = { name: input.name.trim(), unit: input.unit.trim() };
  if (!row.name || !row.unit) throw new Error('Enter the name and the unit');
  await post('material', row, async (api, id, s) => {
    if (get().materials.some((m) => m.id === id)) return;
    try {
      await api.insert('materials', { id, business_id: s.business.id, ...row });
    } catch (e) {
      if (e instanceof ServerError && e.code === '23505') throw new ServerError(`${row.name} is already in the list`, e.code, true);
      throw e;
    }
  });
}

/** Names of the usual materials, with no quantity, so a new shop does not have to type them. */
export async function addUsualMaterials(): Promise<void> {
  for (const m of USUAL) if (!get().materials.some((x) => x.name.toLowerCase() === m.name.toLowerCase())) await addMaterial(m);
}

export async function buyMaterial(input: NoStaff<BuyMaterialInput>): Promise<void> {
  if (input.lines.length === 0) throw new Error('Enter what was bought');
  for (const l of input.lines) {
    if (!get().materials.some((m) => m.id === l.materialId)) throw new Error('Choose the material');
    if (l.qty <= 0 || l.cost <= 0) throw new Error('Enter the quantity and the cost');
  }
  if (input.payment === 'later' && !input.vendorId) throw new Error('Choose the vendor to pay later');
  if (input.gst > 0 && !input.vendorId) throw new Error('Choose the vendor: GST is claimed on their bill');
  const paid = typeof input.payment === 'object' ? input.payment : null;
  await post('money material', input, (api, id, s) => api.call('buy_material', {
    p: {
      id, business_id: s.business.id, lines: input.lines.map((l) => ({ material_id: l.materialId, qty: l.qty, cost: l.cost })), payment: paid ? 'paid' : input.payment,
      pay: paid ? payOf(paid) : null, vendor_id: input.vendorId ?? null, bill_no: input.billNo?.trim() || null, gst: input.gst,
    },
  }));
}

export async function countMaterial(materialId: string, counted: number, reason: string): Promise<void> {
  if (reason.trim().length < 3) throw new Error('Give a reason');
  await post('count material', { materialId, counted, reason: reason.trim() }, async (api, id) => {
    const same = (materialPools(get().moves).get(materialId)?.qty ?? 0) === counted;
    if (sentBefore(id) && same) return;
    if (same) throw new ServerError('The quantity is the same', '', true);
    await api.call('count_material', { p_material: materialId, p_counted: counted, p_reason: reason.trim() });
  });
}

/** Gives the job number. */
export async function giveJob(input: NoStaff<NewJobInput>): Promise<number> {
  const lines = input.lines.filter((l) => l.qty !== 0);
  if (!input.karigarId) throw new Error('Choose the karigar');
  if (lines.length === 0) throw new Error('Enter the pairs to make in each size');
  if (lines.some((l) => l.rate <= 0)) throw new Error('Enter the wage per pair');
  const { answer } = await post('job', { ...input, lines }, (api, id, s) => api.call<number>('give_job', {
    p: {
      id, business_id: s.business.id, karigar_id: input.karigarId, due_on: input.dueOn || null, note: input.note ?? null, material: materials(input.material),
      advance: input.advance, pay: input.advance > 0 ? payOf(input.pay) : null,
      lines: lines.map((l) => ({ design_id: l.designId, size: l.size, colour: l.colour, qty: l.qty, rate: l.rate })),
    },
  }));
  return answer;
}

export async function issueMaterial(jobId: string, issue: readonly { materialId: string; qty: number }[]): Promise<void> {
  const rows = materials(issue);
  if (rows.length === 0) throw new Error('Enter how much material to give');
  // The same material can honestly be given twice, so the same id is used only for a second try soon after.
  await post('money issue', { jobId, rows }, (api, id) => api.call('issue_material', { p_id: id, p_job: jobId, p_material: rows }));
}

/** The lot number, or null when every pair was rejected. */
export async function receiveJob(input: ReceiveJobInput): Promise<number | null> {
  const lines = input.lines.filter((l) => l.good !== 0 || l.rejected !== 0);
  const place = useData.getState().settings.locationId;
  const { answer } = await post('receive job', { ...input, place }, (api, id) => api.call<number | null>('receive_job', {
    p: {
      id, job_id: input.jobId, purchase_id: second(id), location_id: place, lines: lines.map((l) => ({ line_id: l.lineId, good: l.good, rejected: l.rejected })),
      material: input.material.filter((m) => m.used || m.wasted).map((m) => ({ material_id: m.materialId, used: m.used, wasted: m.wasted })),
      prices: input.prices ? { list_price: input.prices.list, mrp: input.prices.mrp, floor_price: input.prices.floor } : null,
      reject_reason: input.rejectReason?.trim() || null, charge_rejected: input.chargeRejected, cut_advance: input.cutAdvance, gst: input.gst ?? 0,
    },
  }));
  return answer;
}

export async function closeJob(input: NoStaff<CloseJobInput>): Promise<void> {
  await post('close job', input, async (api, id) => {
    if (sentBefore(id) && get().jobs.find((j) => j.id === input.jobId)?.closedAt) return;
    await api.call('close_job', { p: { job_id: input.jobId, returned: materials(input.returned), charge_lost: input.chargeLost, reason: input.reason.trim() || null } });
  });
}

export async function settleKarigar(input: NoStaff<SettleInput>): Promise<void> {
  await post('money settle', input, (api, id, s) => api.call('settle_karigar', {
    p: { id, business_id: s.business.id, karigar_id: input.karigarId, amount: input.amount, pay: input.amount > 0 ? payOf(input.pay) : null, final: input.final },
  }));
}

export async function giveAdvance(karigarId: string, amount: Paise, pay: Pay): Promise<void> {
  if (amount <= 0) throw new Error('Enter an amount');
  await post('money karigar advance', { karigarId, amount, pay }, (api, id, s) => api.call('save_money', {
    p: { id, business_id: s.business.id, kind: 'karigar_advance', party_id: karigarId, amount, pay: payOf(pay) },
  }));
}
