import * as react from 'react/jsx-dev-runtime';
import { inLanguage } from './screen';

export type { JSX } from 'react';
export const Fragment = react.Fragment;
export const jsxDEV: typeof react.jsxDEV = (type, props, key, isStatic, source, self) =>
  react.jsxDEV(type, inLanguage(type, props as Record<string, unknown>, Fragment), key, isStatic, source, self);
