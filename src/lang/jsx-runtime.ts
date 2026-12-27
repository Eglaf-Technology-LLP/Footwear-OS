import * as react from 'react/jsx-runtime';
import { inLanguage } from './screen';

/* tsconfig.json and vite.config.ts name this folder as the JSX source, so every element of the app passes here.
   A file that starts with "@jsxImportSource react" is left out: bills and papers stay in English. */

export type { JSX } from 'react';
export const Fragment = react.Fragment;
export const jsx: typeof react.jsx = (type, props, key) => react.jsx(type, inLanguage(type, props as Record<string, unknown>, Fragment), key);
export const jsxs: typeof react.jsxs = (type, props, key) => react.jsxs(type, inLanguage(type, props as Record<string, unknown>, Fragment), key);
