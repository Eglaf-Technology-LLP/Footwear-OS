/** @jsxImportSource react */
import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import type { Batch, Design, Settings, Variant } from '../../data/types';
import { formatINR } from '../../domain/money';
import { encodePriceCode } from '../../domain/priceCode';

export interface TagRow {
  batch: Batch;
  variant: Variant;
  design: Design;
  stock: number;
  code: string;
}

function Barcode({ value }: { value: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    JsBarcode(ref.current, value, { format: 'CODE128C', displayValue: false, height: 34, width: 1.4, margin: 0 });
  }, [value]);
  return <svg ref={ref} className="block h-[8mm] w-full" preserveAspectRatio="none" />;
}

export function TagLabel({ row, settings }: { row: TagRow; settings: Settings }) {
  const code = encodePriceCode(Math.round(row.batch.floorPrice / 100), settings.codeWord);
  return (
    <div className="tag-label flex flex-col justify-between bg-white p-[1.5mm] font-sans text-black">
      <div className="flex items-baseline justify-between text-[6.5pt] leading-none">
        <span className="truncate font-semibold uppercase">{settings.businessName}</span>
        <span className="num text-[8pt] font-bold">MRP {formatINR(row.batch.mrp, true)}</span>
      </div>
      <div className="truncate text-[7.5pt] leading-tight font-semibold">{row.design.name}</div>
      <div className="flex justify-between text-[6.5pt] leading-none">
        <span>
          {row.variant.size !== 'Free' ? `Size ${row.variant.size}` : 'Free size'}
          {row.variant.colour ? ` · ${row.variant.colour}` : ''} · L{row.batch.lotNo}
        </span>
        <span className="font-bold tracking-wider">{code}</span>
      </div>
      <Barcode value={row.code} />
      <div className="num text-center text-[6pt] leading-none tracking-[0.15em]">{row.code}</div>
    </div>
  );
}
