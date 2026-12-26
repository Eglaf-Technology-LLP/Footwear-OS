import { useMemo, useState } from 'react';
import { attempt, Table, useMe, type Notify } from '../../components/kit';
import { parseRupees } from '../../data/purchase';
import { stockByBatch } from '../../data/selectors';
import { useData } from '../../data/store';
import { costOf, LISTS, type ListId } from '../../data/wholesale';
import { useWholesale } from '../../data/wholesaleStore';
import { formatINR } from '../../domain/money';
import { RupeeInput } from '../stockin/Field';

export function PriceLists({ notify }: { notify: Notify }) {
  const me = useMe();
  const { designs, variants, batches, movements } = useData();
  const lists = useWholesale((s) => s.lists);
  const stock = useMemo(() => stockByBatch(movements), [movements]);
  const rows = designs.map((d) => ({ design: d, own: variants.filter((v) => v.designId === d.id) })).filter((r) => r.own.length > 0);
  return (
    <>
      <p className="text-sm text-slate-600">
        Each retailer has a list (A, B or C). Empty means the rate is typed on each order. Only the owner can go below cost.
      </p>
      <Table
        rows={rows}
        keyOf={(r) => r.design.id}
        empty="No designs yet."
        columns={[
          { head: 'Design', cell: (r) => <span className="block min-w-36"><b className="font-medium">{r.design.name}</b><br /><span className="text-xs text-slate-500">{r.design.designNo}</span></span> },
          { head: 'MRP', right: true, cell: (r) => formatINR(Math.min(...r.own.map((v) => v.mrp)), true) },
          ...(me.role === 'owner' ? [{ head: 'Highest cost', right: true, cell: (r: (typeof rows)[number]) => formatINR(costOf(r.own.map((v) => v.id), batches, stock)) }] : []),
          ...LISTS.map((list) => ({
            head: `List ${list}`,
            cell: (r: (typeof rows)[number]) => (
              <Rate key={lists[r.design.id]?.[list]?.rate ?? 0} designId={r.design.id} designNo={r.design.designNo} list={list} notify={notify} staffId={me.id} />
            ),
          })),
        ]}
      />
    </>
  );
}

function Rate({ designId, designNo, list, notify, staffId }: { designId: string; designNo: string; list: ListId; notify: Notify; staffId: string }) {
  const saved = useWholesale((s) => s.lists[designId]?.[list]?.rate);
  const shown = saved ? String(saved / 100) : '';
  const [text, setText] = useState(shown);
  const save = () => {
    if (text.trim() === shown) return;
    const ok = attempt(notify, () => {
      const rate = text.trim() === '' ? null : parseRupees(text);
      if (rate === null && text.trim() !== '') throw new Error('Enter the rate in rupees');
      useWholesale.getState().setRate(designId, list, rate, staffId);
      return `List ${list} of ${designNo} saved`;
    });
    if (!ok) setText(shown);
  };
  return (
    <div className="w-26">
      <RupeeInput
        aria-label={`List ${list} rate of ${designNo}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </div>
  );
}
