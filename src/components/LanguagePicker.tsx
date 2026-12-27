/** @jsxImportSource react */
import { Languages } from 'lucide-react';
import { LANGUAGES, setLanguage, useLanguage, type LangId } from '../lang/say';

/** The language of this device; nobody else's screen changes. small: on a phone only the sign is seen. */
export function LanguagePicker({ small }: { small?: boolean }) {
  const now = useLanguage();
  return (
    <label className="relative flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1.5 text-slate-600 hover:bg-slate-100" title="Language of this device">
      <Languages size={17} aria-hidden />
      <select
        aria-label="Language" className={`max-w-20 cursor-pointer bg-transparent text-sm font-medium outline-none ${small ? 'max-sm:absolute max-sm:inset-0 max-sm:max-w-none max-sm:opacity-0' : ''}`} value={now}
        onChange={(e) => void setLanguage(e.target.value as LangId).catch(() => window.alert('The language did not load. Check the internet and try again.'))}
      >
        {LANGUAGES.map((l) => <option key={l.id} value={l.id} lang={l.id}>{l.name}</option>)}
      </select>
    </label>
  );
}
