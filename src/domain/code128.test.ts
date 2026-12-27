import JsBarcode from 'jsbarcode';
import { expect, it } from 'vitest';
import { readLine, readPicture } from './code128';
import { makeTagCode, parseTagCode } from './tagCode';

/** The bars as the printer of the tags draws them: '1' is black. */
function bars(code: string): string {
  const out = {} as { encodings: { data: string }[] };
  JsBarcode(out, code, { format: 'CODE128C' });
  return out.encodings.map((e) => e.data).join('');
}
/** One line of a picture: each module `unit` dots wide, blurred by `blur` dots, with grain and a shadow. */
function photo(code: string, unit: number, { blur = 0, grain = 0, shadow = 0, light = 230, ink = 30 } = {}): number[] {
  const text = `${'0'.repeat(12)}${bars(code)}${'0'.repeat(12)}`;
  const n = Math.floor(text.length * unit);
  const sharp = Array.from({ length: n * 4 }, (_, i) => (text[Math.floor(i / 4 / unit)] === '1' ? ink : light));
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  return Array.from({ length: n }, (_, i) => {
    const r = Math.max(2, Math.round((blur + 1) * 2));
    let sum = 0;
    for (let k = i * 4 - r; k < i * 4 + r; k++) sum += sharp[Math.min(sharp.length - 1, Math.max(0, k))]!;
    return Math.round((sum / (2 * r)) * (1 - (shadow * i) / n) + grain * random());
  });
}

it('reads every pair of digits', () => {
  for (let i = 0; i < 100; i++) {
    const code = `${String(i).padStart(2, '0')}4096${String(99 - i).padStart(2, '0')}`;
    expect(readLine(photo(code, 3))).toBe(code);
  }
});

it('reads a tag that is upside down, small, blurred, grainy or in shadow', () => {
  const code = makeTagCode(1003, 4);
  expect(readLine(photo(code, 3).reverse())).toBe(code);
  expect(readLine(photo(code, 2.3))).toBe(code);
  expect(readLine(photo(code, 4.7, { blur: 3 }))).toBe(code);
  expect(readLine(photo(code, 4, { grain: 40, blur: 1 }))).toBe(code);
  expect(readLine(photo(code, 5, { shadow: 0.6 }))).toBe(code);
  expect(readLine(photo(code, 4, { light: 120, ink: 80 }))).toBe(code);
});

it('never makes up a code', () => {
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) {
    let level = 200;
    const line = Array.from({ length: 640 }, () => (random() < 0.25 ? (level = random() * 255) : level));
    const read = readLine(line);
    if (read) expect(parseTagCode(read)).toBeNull();
  }
  expect(readLine(Array.from({ length: 640 }, () => 128))).toBeNull();
  // One bar painted over
  const spoiled = photo(makeTagCode(1003, 4), 3);
  for (let i = 150; i < 165; i++) spoiled[i] = 230;
  expect(readLine(spoiled)).toBeNull();
});

it('finds the tag in a whole picture, lying or standing', () => {
  const code = makeTagCode(87, 12345);
  const line = photo(code, 3, { grain: 10 });
  const [w, h] = [line.length + 60, 300];
  const picture = (dot: (x: number, y: number) => number, width: number, height: number) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([dot(x, y), dot(x, y), dot(x, y), 255], (y * width + x) * 4);
    return { data, width, height };
  };
  const lying = (x: number, y: number) => (y > 150 && y < 210 ? line[x - 30] ?? 200 : 200);
  expect(readPicture(picture(lying, w, h))).toBe(code);
  expect(readPicture(picture((x, y) => lying(y, x), h, w))).toBe(code);
  expect(readPicture(picture(() => 200, 300, 200))).toBeNull();
});
