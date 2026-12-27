import { expect, test } from '@playwright/test';

test('the colours of a device are kept, and text can be read in each of them', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Who is at the counter?').waitFor();
  await page.keyboard.type('1111');
  await expect(page.getByText('Who is at the counter?')).toBeHidden();
  for (const [name, id] of [['Jamun', 'jamun'], ['Neel', 'neel'], ['Mehendi', 'mehendi'], ['Mor pankh', 'mor']] as const) {
    await page.getByRole('button', { name: 'Colours', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name }).click();
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-look', id);
    // WCAG AA: 4.5 to 1 for text of normal size
    const weak = await page.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      const css = getComputedStyle(document.documentElement);
      const light = (v: string) => {
        c.fillStyle = v === 'white' ? v : css.getPropertyValue(`--color-${v}`).trim();
        c.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((x) => (x / 255 <= 0.03928 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      return [['slate-500', 'slate-100'], ['slate-500', 'white'], ['slate-600', 'slate-100'], ['brand-700', 'white'], ['brand-700', 'brand-100'], ['white', 'brand-600'], ['brand-100', 'brand-900'], ['brand-100', 'brand-800'], ['brand-950', 'accent'], ['accent', 'brand-700'], ['slate-500', 'slate-200']]
        .map(([a, b]) => ({ a, b, r: (Math.max(light(a!), light(b!)) + 0.05) / (Math.min(light(a!), light(b!)) + 0.05) }))
        .filter((x) => x.r < 4.5);
    });
    expect(weak, name).toEqual([]);
  }
});

test('on a phone the bill is reached from the bar at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByText('Who is at the counter?').waitFor();
  await page.keyboard.type('3333');
  await page.getByRole('button', { name: /Velvet wedding mojdi/ }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /^8/ }).first().click();
  await page.getByRole('button', { name: /See the bill/ }).click();
  await expect(page.getByRole('button', { name: /Save bill/ })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: /See the bill/ })).toBeHidden();
});
