import type { ReactNode } from 'react';
import { Printer } from 'lucide-react';
import { printWithPage } from '../lib/util';
import { Button, Modal, PrintPortal } from './ui';

/** Shows an A4 paper on screen and prints exactly that. */
export function PrintDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const paper = <div className="bg-white text-[12px] leading-snug text-black">{children}</div>;
  return (
    <Modal
      title={title}
      size="xl"
      onClose={onClose}
      footer={
        <div className="flex justify-end">
          <Button tone="primary" onClick={() => printWithPage('size: A4; margin: 12mm')}>
            <Printer size={16} /> Print
          </Button>
        </div>
      }
    >
      <div className="overflow-x-auto">
        <div className="min-w-[620px]">{paper}</div>
      </div>
      <PrintPortal>{paper}</PrintPortal>
    </Modal>
  );
}

export const cellClass = 'border border-black px-1.5 py-1 align-top';
