import { Keyboard, MonitorSmartphone } from 'lucide-react';
import { Button, Modal } from '../../components/ui';
import { useCounterLook } from '../../data/counterWork';
import { play } from '../../lib/sound';

/** How this device works. Another counter may choose otherwise. */
export function ThisCounterDialog({ onKeys, onClose }: { onKeys: () => void; onClose: () => void }) {
  const { touch, sound } = useCounterLook();
  const row = 'flex items-start gap-3 rounded-xl p-3 ring-1 ring-slate-200';
  return (
    <Modal title="This counter" size="sm" onClose={onClose}>
      <div className="space-y-2 text-sm">
        <label className={row}>
          <input type="checkbox" className="mt-1" checked={touch} onChange={(e) => useCounterLook.setState({ touch: e.target.checked })} />
          <span><b>Big buttons</b><span className="block text-xs text-slate-500">For a tablet: larger pictures, and a number pad for amounts and the mobile number.</span></span>
        </label>
        <label className={row}>
          <input type="checkbox" className="mt-1" checked={sound} onChange={(e) => { useCounterLook.setState({ sound: e.target.checked }); if (e.target.checked) play('right'); }} />
          <span><b>Sound when a tag is scanned</b><span className="block text-xs text-slate-500">One beep: right. Two low beeps: wrong tag, or no pair left.</span></span>
        </label>
        <div className={row}>
          <MonitorSmartphone size={18} className="mt-0.5 shrink-0 text-brand-700" />
          <span className="flex-1"><b>Screen for the customer</b><span className="block text-xs text-slate-500">Opens a second window with the goods, the price, the saving and the UPI code. Move it to the screen that faces the customer.</span>
            <Button className="mt-2 py-1.5 text-xs" onClick={() => window.open(`${window.location.pathname}#/display`, 'fos-display', 'popup,width=1024,height=700')}>Open the customer screen</Button>
          </span>
        </div>
        <Button className="w-full" onClick={onKeys}><Keyboard size={16} /> Keys of the counter</Button>
      </div>
    </Modal>
  );
}
