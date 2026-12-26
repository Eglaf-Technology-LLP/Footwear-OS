/** Common size runs. A design keeps whatever sizes it was first received in; more can be added. */
export const SIZE_RUNS: { id: string; label: string; sizes: string[] }[] = [
  { id: 'gents', label: 'Gents 6-11', sizes: ['6', '7', '8', '9', '10', '11'] },
  { id: 'ladies', label: 'Ladies 3-8', sizes: ['3', '4', '5', '6', '7', '8'] },
  { id: 'kids', label: 'Kids 8C-3', sizes: ['8C', '9C', '10C', '11C', '12C', '13C', '1', '2', '3'] },
  { id: 'eu', label: 'EU 36-45', sizes: ['36', '37', '38', '39', '40', '41', '42', '43', '44', '45'] },
  { id: 'free', label: 'Free size', sizes: ['Free'] },
];

/** "10c " and "10C" are one size; "free" is always written "Free". */
export function normaliseSize(raw: string): string {
  const s = raw.trim().toUpperCase();
  return s === 'FREE' ? 'Free' : s;
}

/** Kids sizes (8C-13C) come before 1, 2, 3; anything that is not a number goes last. */
export function compareSizes(a: string, b: string): number {
  const rank = (s: string): [number, number] => {
    const m = /^(\d+(?:\.\d+)?)(C?)$/i.exec(s);
    return m ? [m[2] ? 0 : 1, Number(m[1])] : [2, 0];
  };
  const [ga, na] = rank(a);
  const [gb, nb] = rank(b);
  return ga - gb || na - nb || a.localeCompare(b);
}
