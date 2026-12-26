import type { ReceiptPlan } from '../../data/karigar';
import { formatINR } from '../../domain/money';

/** What the lot will do, in words. Cost is for the owner only. */
export function PayInfo({ plan, showCost }: { plan: ReceiptPlan; showCost: boolean }) {
  return (
    <div className="num rounded-xl bg-slate-50 p-3 text-sm">
      Wages for {plan.good} good {plan.good === 1 ? 'pair' : 'pairs'}: <b>{formatINR(plan.wages)}</b>
      {showCost && plan.good > 0 ? (
        <div className="text-slate-600">
          Material {formatINR(plan.materialPerPair)} + wage {formatINR(Math.round(plan.wages / plan.good))} = cost <b>{formatINR(plan.materialPerPair + Math.round(plan.wages / plan.good))}</b> a pair
        </div>
      ) : null}
    </div>
  );
}
