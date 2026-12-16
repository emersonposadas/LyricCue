const { test, expect } = require('@playwright/test');
test.use({ serviceWorkers: 'block' });

test('shared links open the exact song and survive reload and selection', async ({ page }) => {
  await page.goto('/#song=prenda-del-alma');
  await expect(page.locator('#stageTitle')).toHaveText('Prenda Del Alma');
  await expect(page.locator('#songSelect')).toHaveValue('prenda-del-alma');
  await page.locator('#songSelect').selectOption('la-chona-pista');
  await page.reload();
  await expect(page.locator('#stageTitle')).toHaveText('La Chona [PISTA]');
  await page.evaluate(() => { location.hash = 'song=prenda-del-alma'; });
  await expect(page.locator('#songSelect')).toHaveValue('prenda-del-alma');
  await page.goto('/#song=unknown');
  await expect(page.locator('#stageTitle')).toHaveText('Canción no disponible');
  await expect(page.locator('#shareSong')).toBeDisabled();
  await expect(page).toHaveURL(/#song=unknown$/);
});

test('native share receives current song link and cancellation stays silent', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.share = async data => { window.shared = data; };
  });
  await page.goto('/#song=prenda-del-alma');
  const button = page.getByRole('button', { name: 'Compartir canción' });
  await expect(button).toBeInViewport();
  await button.click();
  expect(await page.evaluate(() => window.shared)).toEqual({
    title: 'Prenda Del Alma · LyricCue', url: 'http://127.0.0.1:4173/#song=prenda-del-alma'
  });
  await page.evaluate(() => {
    navigator.share = async () => { throw new DOMException('Cancelled', 'AbortError'); };
  });
  await button.click();
  await expect(button).toBeEnabled();
  await expect(page.locator('#shareStatus')).toBeEmpty();
});

test('fallback copies the link or offers manual copying', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.share = undefined;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => { window.copied = text; }
    } });
  });
  await page.goto('/#song=la-chona-pista');
  await page.locator('#shareSong').click();
  expect(await page.evaluate(() => window.copied)).toContain('#song=la-chona-pista');
  await expect(page.locator('#shareStatus')).toContainText('Enlace copiado');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Denied'); }; });
  page.once('dialog', async dialog => {
    expect(dialog.defaultValue()).toContain('#song=la-chona-pista');
    await dialog.dismiss();
  });
  await page.locator('#shareSong').click();
  await expect(page.locator('#shareSong')).toBeEnabled();
});
