import { inputClass } from '../features/stockin/Field';
import { LIVE } from '../data/mode';
import { useData } from '../data/store';
import { theEngine } from './account';
import { isCounter, useLive } from './engine';

/** On an owner's or manager's login with several places: for which one this screen works. */
export function PlacePicker({ disabled = false }: { disabled?: boolean }) {
  const counter = useLive(isCounter);
  const locations = useData((s) => s.locations);
  const here = useData((s) => s.settings.locationId);
  if (!LIVE || counter || locations.length < 2) return null;
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="shrink-0 text-slate-600">Working for</span>
      <select className={inputClass} value={here} disabled={disabled} onChange={(e) => theEngine().choosePlace(e.target.value)}>
        {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
    </label>
  );
}
