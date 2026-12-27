/**
 * Reads our own tags (Code 128, set C, digits only) from a line of a camera picture. Not every browser can
 * read barcodes by itself (iPhone cannot), so this small reader is part of the app and works with no internet.
 */

/** Widths of the 3 bars and 3 gaps of each value, 11 modules together. 105 starts set C, 106 stops. */
const PATTERNS = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 233111'
).split(' ').map((p) => [...p].map(Number));
const START_C = 105;
const STOP = 106;

/** How far six widths are from a pattern, in modules squared. */
function distance(edges: readonly number[], at: number, unit: number, value: number): number {
  let d = 0;
  for (let k = 0; k < 6; k++) {
    const e = (edges[at + k + 1]! - edges[at + k]!) / unit - PATTERNS[value]![k]!;
    d += e * e;
  }
  return d;
}

/** The value whose bars begin at edge `at`; -1 when nothing is near enough. */
function valueAt(edges: readonly number[], at: number): number {
  const unit = (edges[at + 6]! - edges[at]!) / 11;
  let best = -1;
  let least = 0.9;
  for (let v = 0; v < PATTERNS.length; v++) {
    const d = distance(edges, at, unit, v);
    if (d < least) [best, least] = [v, d];
  }
  return best;
}

/**
 * Where light turns to dark and back, between two dots where needed. The first edge is the left side of a bar.
 * A dot is dark when it is darker than its neighbourhood, so a shadow over half the tag does no harm.
 */
function edgesOf(line: ArrayLike<number>): number[] {
  const n = line.length;
  const half = Math.max(8, Math.round(n / 32));
  const sums = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sums[i + 1] = sums[i]! + line[i]!;
  const edges: number[] = [];
  let dark = false;
  let before = 0;
  for (let i = 0; i < n; i++) {
    const [from, to] = [Math.max(0, i - half), Math.min(n, i + half + 1)];
    const level = line[i]! - (sums[to]! - sums[from]!) / (to - from);
    // On plain paper the small unevenness is not a bar.
    if (dark ? level > 4 : level < -4) {
      edges.push(i === 0 ? 0 : i - Math.min(1, Math.max(0, level / (level - before || 1))));
      dark = !dark;
    }
    before = level;
  }
  return edges;
}

function readEdges(edges: readonly number[]): string | null {
  for (let start = 0; start + 6 < edges.length; start += 2) {
    const unit = (edges[start + 6]! - edges[start]!) / 11;
    if (distance(edges, start, unit, START_C) > 0.9 || valueAt(edges, start) !== START_C) continue;
    const values: number[] = [];
    for (let at = start + 6; at + 6 < edges.length; at += 6) {
      const v = valueAt(edges, at);
      if (v < 0) break;
      if (v === STOP) {
        const check = values.pop();
        const sum = values.reduce((a, x, i) => a + x * (i + 1), START_C);
        if (values.length > 0 && values.every((x) => x < 100) && sum % 103 === check) return values.map((x) => String(x).padStart(2, '0')).join('');
        break;
      }
      values.push(v);
    }
  }
  return null;
}

/** Digits on one line of dots (0 black, 255 white), read from either side. */
export function readLine(line: ArrayLike<number>): string | null {
  return readEdges(edgesOf(line)) ?? readEdges(edgesOf(Array.from(line).reverse()));
}

/** A picture as the canvas gives it (red, green, blue, opacity). The tag may lie across or stand up. */
export function readPicture({ data, width, height }: { data: ArrayLike<number>; width: number; height: number }): string | null {
  const along = (across: boolean, share: number): string | null => {
    const [length, side] = across ? [width, height] : [height, width];
    const middle = Math.min(side - 2, Math.max(1, Math.round(side * share)));
    const line = new Float64Array(length);
    for (let i = 0; i < length; i++) {
      // Three lines side by side: less grain.
      for (let k = middle - 1; k <= middle + 1; k++) {
        const at = (across ? k * width + i : i * width + k) * 4;
        line[i]! += (data[at]! * 3 + data[at + 1]! * 6 + data[at + 2]!) / 30;
      }
    }
    return readLine(line);
  };
  for (const share of [0.5, 0.45, 0.55, 0.4, 0.6, 0.33, 0.67, 0.25, 0.75, 0.15, 0.85]) {
    const code = along(true, share) ?? along(false, share);
    if (code) return code;
  }
  return null;
}
