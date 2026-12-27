/*
 * Lists the texts of the app that have no Hindi or Gujarati yet:   node scripts/words.mjs
 * Add them to src/lang/hi.json and src/lang/gu.json. {0}, {1} stand for what is filled in.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSync } from 'rolldown/experimental';

/** Demo data, files for other programs, and what customers read. */
const SKIP = /demo|tally\.ts|xlsx|words\.ts|gstin\.ts|gstPack|exportLists|ShoeArt|PublicShop|CatalogPage|catalogSource|main\.tsx|src\/lang|idb|util\.ts|\.test\./i;
const NOT_SHOWN = /^(className|key|id|type|d|href|rel|target|role|name|tone|size|route|kind|src|style|inputMode|autoComplete|file|accept|capture|htmlFor|to|viewBox|fill|stroke.*|xmlns|preserveAspectRatio|data-.*|aria-(live|modal|hidden|current))$/;
const CLASSES = /(^|\s)(px-|py-|p-\d|ring-|bg-|text-|flex|grid|rounded|w-|h-|font-)/;

const files = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
const jsxText = (t) => t.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').split(/\r?\n/).map((l, i, a) => (i ? l.trimStart() : l)[i < a.length - 1 ? 'trimEnd' : 'toString']()).filter(Boolean).join(' ');
const count = (s) => {
  const seen = new Map();
  return s.replace(/\{(\d+)\}/g, (_, n) => `{${seen.get(n) ?? seen.set(n, seen.size).get(n)}}`);
};

/** English text to the files that show it. */
export function texts(dirs = ['src']) {
  const out = new Map();
  for (const file of dirs.flatMap((d) => (statSync(d).isDirectory() ? files(d) : [d]))) {
    const source = readFileSync(file, 'utf8');
    if (!/\.tsx?$/.test(file) || SKIP.test(file) || source.startsWith('/** @jsxImportSource react')) continue;
    const add = (raw) => {
      const s = count(raw.replace(/\s+/g, ' ').trim());
      if (/[A-Za-z]{2}/.test(s.replace(/\{\d+\}/g, '')) && !/^[a-z]?\S*[_/]\S*$|https?:|^\S+\.(json|csv|xlsx)$/.test(s)) out.set(s, [...(out.get(s) ?? []), file]);
    };
    const visit = (n, attribute = false) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach((x) => visit(x, attribute));
      if (!n.type || /^(Import|Export)\w*Declaration$/.test(n.type) && n.source) return;
      if (n.type.startsWith('TS') && !/Expression|NonNull/.test(n.type)) return;
      if (n.type === 'JSXAttribute') return NOT_SHOWN.test(n.name.name ?? '') ? undefined : visit(n.value, true);
      if (n.type === 'JSXElement' || n.type === 'JSXFragment') {
        const icon = (c) => c && (c.type === 'JSXElement' || (c.type === 'JSXText' && !jsxText(c.value).trim()));
        const list = [...n.children];
        while (icon(list[0])) list.shift();
        while (icon(list.at(-1))) list.pop();
        let i = 0;
        add(list.map((c) => {
          if (c.type === 'JSXText') return jsxText(c.value);
          if (c.type === 'JSXExpressionContainer' && c.expression.type === 'JSXEmptyExpression') return '';
          return c.type === 'JSXExpressionContainer' && typeof c.expression.value === 'string' ? c.expression.value : `{${i++}}`;
        }).join(''));
        visit(n.children.filter((c) => c.type !== 'JSXText'));
        return visit(n.openingElement?.attributes);
      }
      if (n.type === 'TemplateLiteral') {
        const s = n.quasis.map((q, i) => q.value.cooked + (i < n.expressions.length ? `{${i}}` : '')).join('');
        if (s.includes(' ') && !CLASSES.test(s)) add(s);
        return visit(n.expressions);
      }
      if (n.type === 'Literal') {
        if (typeof n.value === 'string' && /^[A-Z][a-z]|[a-z] [a-z]/.test(n.value) && !CLASSES.test(n.value)) add(n.value);
        return undefined;
      }
      if (n.type === 'BinaryExpression' && /^[!=]==$/.test(n.operator)) return visit([n.left, n.right].filter((x) => x.type !== 'Literal'));
      for (const [k, v] of Object.entries(n)) if (k !== 'type' && (k !== 'key' || n.computed)) visit(v, attribute);
    };
    visit(parseSync(file, source).program.body);
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [hi, gu] = ['hi', 'gu'].map((l) => JSON.parse(readFileSync(`src/lang/${l}.json`, 'utf8')));
  const missing = [...texts()].filter(([s]) => !hi[s] || !gu[s]);
  for (const [s, where] of missing) console.log(`${where[0]}\t${s}`);
  console.log(`${missing.length} texts without a translation`);
}
