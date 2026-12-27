/** Writes films.json (every line to be spoken) from films.js. */
import { readFileSync, writeFileSync } from 'node:fs'; import { TMP } from './app.mjs';
const w = { META: {} }; new Function('window', readFileSync(new URL('./films.js', import.meta.url), 'utf8'))(w); writeFileSync(`${TMP}/films.json`, JSON.stringify(w.FILMS));
