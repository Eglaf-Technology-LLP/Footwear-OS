import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readDay, readXlsx, toXlsx } from './xlsx';

const file = () => toXlsx([
  { name: 'Sales: today', kinds: ['text', 'date', 'money', 'number', 'percent'], total: true, rows: [['Item & size', 'Day', 'Amount', 'Pairs', 'Share'], ['=मोजड़ी <8>', '2026-12-27', 123_450, 2, 12.5], ['', null, -5, 0, undefined], ['Total', '', 123_445, 2, 100]] },
  { name: 'Sales/ today', kinds: ['text'], rows: [['Only']] },
]);

it('writes a file that it reads back the same, money in rupees and no formula', async () => {
  expect(await readXlsx(file())).toEqual([['Item & size', 'Day', 'Amount', 'Pairs', 'Share'], ['=मोजड़ी <8>', '46383', '1234.5', '2', '12.5'], ['', '', '-0.05', '0'], ['Total', '', '1234.45', '2', '100']]);
  expect(new TextDecoder().decode(file())).not.toContain('<f>');
});

it('makes a sound zip, and reads one that was packed by another program', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xlsx-'));
  writeFileSync(join(dir, 'a.xlsx'), file());
  expect(execFileSync('unzip', ['-t', 'a.xlsx'], { cwd: dir }).toString()).toContain('No errors');
  execFileSync('unzip', ['-q', 'a.xlsx', '-d', 'x'], { cwd: dir });
  execFileSync('zip', ['-qr', '../b.xlsx', '.'], { cwd: join(dir, 'x') });
  expect((await readXlsx(readFileSync(join(dir, 'b.xlsx'))))[1]![0]).toBe('=मोजड़ी <8>');
});

it('refuses what is not Excel, and reads days', async () => {
  await expect(readXlsx(new TextEncoder().encode('a,b\n1,2'))).rejects.toThrow('not an Excel');
  expect(['46383', '27/12/2026', '7-3-26', '2026-12-27', '31/02/2026', 'soon', ''].map(readDay)).toEqual(['2026-12-27', '2026-12-27', '2026-03-07', '2026-12-27', null, null, null]);
});
