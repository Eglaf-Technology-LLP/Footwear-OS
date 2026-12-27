import { useState } from 'react';
import { Camera, Trash2 } from 'lucide-react';
import { DesignImage } from '../../components/DesignImage';
import { Button, Modal } from '../../components/ui';
import { brandsOf, sameBrand } from '../../data/brands';
import { useData } from '../../data/store';
import type { Design, ShoeStyle } from '../../data/types';
import { shrinkPhoto } from '../../lib/photo';
import { uid } from '../../lib/util';
import { CATEGORY_DEFAULTS, OCCASIONS, colourHex, nextDesignNo } from './catalog';
import { Field, inputClass } from './Field';

/** Adds a design, or changes one. Sizes, colours and prices come from the purchase, not from here. */
export function DesignDialog({
  design,
  staffId,
  onSaved,
  onClose,
}: {
  design?: Design | undefined;
  staffId: string;
  onSaved: (design: Design, colour: string) => void;
  onClose: () => void;
}) {
  const designs = useData((s) => s.designs);
  const taxClasses = useData((s) => s.settings.taxClasses);
  const saveDesign = useData((s) => s.saveDesign);

  const first = CATEGORY_DEFAULTS[0]!;
  const [category, setCategory] = useState<ShoeStyle>(design?.style ?? first.id);
  const [designNo, setDesignNo] = useState(design?.designNo ?? nextDesignNo(first.prefix, designs));
  const [name, setName] = useState(design?.name ?? '');
  const [colour, setColour] = useState('');
  const [occasion, setOccasion] = useState(design?.occasion ?? 'daily');
  const [hsn, setHsn] = useState(design?.hsn ?? first.hsn);
  const [taxClass, setTaxClass] = useState(design?.taxClass ?? first.taxClass);
  const [searchTerms, setSearchTerms] = useState(design?.searchTerms ?? '');
  const [brand, setBrand] = useState(design?.brand ?? '');
  const [photo, setPhoto] = useState<string | undefined>(design?.photos?.[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickCategory = (id: ShoeStyle) => {
    const before = CATEGORY_DEFAULTS.find((c) => c.id === category);
    const next = CATEGORY_DEFAULTS.find((c) => c.id === id);
    setCategory(id);
    if (!next || !before) return;
    // Replace only what the person has not typed over.
    if (!design && designNo === nextDesignNo(before.prefix, designs)) setDesignNo(nextDesignNo(next.prefix, designs));
    if (hsn === before.hsn) setHsn(next.hsn);
    if (taxClass === before.taxClass) setTaxClass(next.taxClass);
  };

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      setPhoto(await shrinkPhoto(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The photo could not be read');
    } finally {
      setBusy(false);
    }
  };

  const draft: Design = {
    id: design?.id ?? '',
    designNo: designNo.trim().toUpperCase(),
    name: name.trim(),
    category,
    occasion,
    style: category,
    colourHex: design && !colour.trim() ? design.colourHex : colourHex(colour),
    accentHex: design?.accentHex ?? '#fde68a',
    taxClass,
    hsn: hsn.trim(),
    searchTerms: searchTerms.trim(),
    ...(brand.trim() || design?.brand ? { brand: sameBrand(brand, designs.filter((d) => d.id !== design?.id)) } : {}),
    ...(photo ? { photos: [photo] } : {}),
  };

  const save = () => {
    if (!draft.name) return setError('Enter the name');
    if (!draft.designNo) return setError('Enter the design number');
    if (!/^\d{4,8}$/.test(draft.hsn)) return setError('HSN must be 4 to 8 digits');
    const saved = { ...draft, id: design?.id ?? uid() };
    try {
      saveDesign(saved, staffId);
    } catch (e) {
      return setError(e instanceof Error ? e.message : 'The design was not saved');
    }
    onSaved(saved, colour.trim());
  };

  return (
    <Modal
      title={design ? `Change ${design.designNo}` : 'New design'}
      size="lg"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span role="alert" className="text-sm font-medium text-rose-700">
            {error}
          </span>
          <div className="flex shrink-0 gap-2">
            <Button onClick={onClose}>Close</Button>
            <Button tone="primary" onClick={save} disabled={busy}>
              Save design
            </Button>
          </div>
        </div>
      }
    >
      <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
        <div>
          <div className="flex h-36 items-center justify-center rounded-xl bg-slate-50 ring-1 ring-slate-200">
            <DesignImage design={draft} className="h-32 w-40" />
          </div>
          <div className="mt-2 flex gap-2">
            <label className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-white px-3 py-2 text-sm font-medium ring-1 ring-slate-300 focus-within:ring-2 focus-within:ring-indigo-500 hover:bg-slate-50">
              <Camera size={16} /> {busy ? 'Reading…' : photo ? 'Change photo' : 'Add photo'}
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                aria-label="Photo"
                onChange={(e) => {
                  void onPhoto(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
            {photo ? (
              <Button aria-label="Remove photo" onClick={() => setPhoto(undefined)}>
                <Trash2 size={16} />
              </Button>
            ) : null}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name" className="col-span-2">
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Velvet wedding mojdi" autoFocus />
          </Field>
          <Field label="Category">
            <select className={inputClass} value={category} onChange={(e) => pickCategory(e.target.value as ShoeStyle)}>
              {CATEGORY_DEFAULTS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Brand" hint="Leave empty for handmade pairs">
            <input className={inputClass} list="brands-in-use" maxLength={60} value={brand} onChange={(e) => setBrand(e.target.value)} />
            <datalist id="brands-in-use">{brandsOf(designs).map((b) => <option key={b} value={b} />)}</datalist>
          </Field>
          <Field label="Design number">
            <input className={inputClass} value={designNo} onChange={(e) => setDesignNo(e.target.value)} />
          </Field>
          {design ? null : (
            <Field label="Colour" hint="More colours can be added in a purchase">
              <input className={inputClass} value={colour} onChange={(e) => setColour(e.target.value)} placeholder="Maroon" />
            </Field>
          )}
          <Field label="Occasion">
            <select className={`${inputClass} capitalize`} value={occasion} onChange={(e) => setOccasion(e.target.value)}>
              {OCCASIONS.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </Field>
          <Field label="HSN code" hint="Check with the CA: it depends on the material">
            <input className={`num ${inputClass}`} inputMode="numeric" value={hsn} onChange={(e) => setHsn(e.target.value)} />
          </Field>
          <Field label="GST">
            <select className={inputClass} value={taxClass} onChange={(e) => setTaxClass(e.target.value)}>
              {Object.entries(taxClasses).map(([id, rule]) => (
                <option key={id} value={id}>
                  {rule.kind === 'fixed' ? `Fixed ${rule.rate}%` : `By price: ${rule.lowRate}% or ${rule.highRate}%`}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Other search words" hint="What staff call it: mojari, shaadi, zari" className="col-span-2">
            <input className={inputClass} value={searchTerms} onChange={(e) => setSearchTerms(e.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
