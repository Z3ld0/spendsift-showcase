import { strict as assert } from 'node:assert';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appUrl = process.env.APP_URL ?? 'http://localhost:4176/herramientas/spendsift/';
const captureDirectory = path.join(projectRoot, 'output/playwright');
const browserErrors = [];
const locales = ['en-CA', 'es-MX', 'fr-CA'];

await mkdir(captureDirectory, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  await checkManualDesktopGuide(browser);
  await checkGuideWithoutOwnData(browser);
  await checkMobileGuide(browser);
  assert.deepEqual(browserErrors, [], 'guide flow must not raise browser errors');
  console.log('Guide flow passed offline on desktop and 390px mobile.');
} finally {
  await browser.close();
}

async function checkManualDesktopGuide(browserInstance) {
  const context = await browserInstance.newContext({
    viewport: { width: 1440, height: 960 },
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    observeErrors(page);
    await prepareOffline(page, context);
    await page.getByTestId('language').selectOption('en-CA');

    await page.locator('.demo-tag').waitFor({ state: 'visible' });
    await page.getByTestId('totals-CAD').waitFor({ state: 'visible' });
    assert.equal(await page.getByTestId('totals-MXN').count(), 0);

    await page.getByTestId('add').click();
    await page.getByTestId('manual').click();
    await page.locator('.demo-note').waitFor({ state: 'visible' });
    await page.getByTestId('currency-field').click();
    await page.locator('[data-currency="MXN"]').click();
    await page.getByTestId('description').fill('Guía · cargo propio');
    await page.getByTestId('amount').fill('49.75');
    await page.getByTestId('save-row').click();

    const total = page.getByTestId('totals-MXN');
    await total.waitFor({ state: 'visible' });
    assert.match(await total.innerText(), /MXN/);
    assert.equal((await total.innerText()).replace(/\D/g, ''), '4975');
    await page.locator('.demo-tag').waitFor({ state: 'detached' });
    await page.getByTestId('demo').waitFor({ state: 'visible' });

    const movementFilter = page.locator('.ds-movements-panel .ds-heading-select select');
    await movementFilter.selectOption('expense');
    assert.equal(await movementFilter.inputValue(), 'expense');
    const ownRow = page.locator('.ds-movements-panel .ds-movement-row').filter({ hasText: 'Guía cargo propio' });
    await ownRow.waitFor({ state: 'visible' });
    const originalRowText = await ownRow.innerText();
    assert.match(originalRowText, /MXN/);
    assert.match(originalRowText, /49[.,]75/);

    assert.equal(await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches), true);
    await page.evaluate(() => window.scrollTo(0, 0));
    const initialScroll = await page.evaluate(() => window.scrollY);
    const guideButton = page.locator('main').getByTestId('guide');
    await guideButton.waitFor({ state: 'visible' });
    await guideButton.click();

    const dialog = page.getByTestId('guide-dialog');
    await waitForStep(page, 1);
    await assertReducedMotion(dialog);
    assert.equal(await dialog.evaluate((element) => element instanceof HTMLDialogElement && element.open), true);
    const languageSelect = page.getByTestId('guide-language');
    const languageValues = await languageSelect.locator('option').evaluateAll((options) => options.map((option) => option.value));
    assert.deepEqual(languageValues.sort(), [...locales].sort());
    for (const locale of locales) await selectGuideLocale(page, locale, 1);
    await selectGuideLocale(page, 'en-CA', 1);

    await page.getByTestId('guide-finding').click();
    await waitForStep(page, 2);
    await assertLinkedMovements(page);
    assert.equal(await movementFilter.inputValue(), 'expense', 'guide navigation must preserve the real movement filter');
    for (const locale of ['fr-CA', 'es-MX', 'en-CA']) await selectGuideLocale(page, locale, 2);
    await selectGuideLocale(page, 'es-MX', 2);
    await capture(page, 'guia-escritorio');

    await page.getByTestId('guide-back').click();
    await waitForStep(page, 1);
    assert.equal(await movementFilter.inputValue(), 'expense');
    await page.getByTestId('guide-finding').click();
    await waitForStep(page, 2);
    await page.getByTestId('guide-skip').click();
    await waitForClosed(page);
    await assertRestoredFocusAndScroll(page, 'guide', initialScroll);

    await guideButton.click();
    await waitForStep(page, 1);
    await page.getByTestId('guide-finding').click();
    await waitForStep(page, 2);
    await page.getByTestId('guide-exit').click();
    await waitForClosed(page);
    await assertRestoredFocusAndScroll(page, 'guide', initialScroll);

    await page.getByTestId('help').click();
    await page.getByTestId('guide-replay').click();
    await waitForStep(page, 1);
    await page.getByTestId('guide-finding').click();
    await waitForStep(page, 2);
    await assertLinkedMovements(page);
    assert.equal(await movementFilter.inputValue(), 'expense');

    const next = page.getByTestId('guide-next');
    await next.focus();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'guide-next');
    await page.keyboard.press('Enter');
    await waitForStep(page, 3);
    assert.equal(await movementFilter.inputValue(), 'expense', 'guide steps must keep the real movement filter');

    await selectGuideLocale(page, 'fr-CA', 3);
    const amount = page.getByTestId('guide-amount');
    await amount.fill('12,50');
    assert.equal(await amount.inputValue(), '12,50');
    await selectGuideLocale(page, 'es-MX', 3);
    assert.equal(await amount.inputValue(), '12.50');
    await selectGuideLocale(page, 'en-CA', 3);
    assert.equal(await amount.inputValue(), '12.50');

    await page.getByTestId('guide-back').click();
    await waitForStep(page, 2);
    assert.equal(await movementFilter.inputValue(), 'expense');
    await page.getByTestId('guide-next').click();
    await waitForStep(page, 3);
    await selectGuideLocale(page, 'es-MX', 3);
    await amount.fill('12.50');
    assert.equal(await page.getByTestId('guide-confirm').isDisabled(), false);
    await page.getByTestId('guide-confirm').click();
    await waitForStep(page, 4);

    const guideValue = page.getByTestId('guide-value');
    await guideValue.waitFor({ state: 'visible' });
    assert.match(await guideValue.innerText(), /MXN/);
    assert.match(await guideValue.innerText(), /12[.,]50/);
    assert.equal(await movementFilter.inputValue(), 'expense');
    for (const locale of ['fr-CA', 'en-CA', 'es-MX']) await selectGuideLocale(page, locale, 4);

    await page.getByTestId('guide-restart').click();
    await waitForStep(page, 1);
    assert.equal(await movementFilter.inputValue(), 'expense', 'restarting the guide must preserve the real filter');
    await page.getByTestId('guide-finding').click();
    await waitForStep(page, 2);
    await page.getByTestId('guide-next').click();
    await waitForStep(page, 3);
    await page.getByTestId('guide-amount').fill('12.50');
    await page.getByTestId('guide-confirm').click();
    await waitForStep(page, 4);
    await page.getByTestId('guide-own').click();
    await waitForClosed(page);

    assert.equal(await page.getByTestId('manual').count(), 0, 'guide-own must return to the tool when personal rows exist');
    await ownRow.waitFor({ state: 'visible' });
    const finalRowText = await ownRow.innerText();
    assert.equal(await page.locator('.ds-movements-panel .ds-movement-row').count(), 1);
    assert.equal((await page.getByTestId('savings-MXN').innerText()).replace(/\D/g, ''), '000');
    assert.match(finalRowText, /MXN/);
    assert.match(finalRowText, /49[.,]75/);
    assert.equal((await total.innerText()).replace(/\D/g, ''), '4975');
    assert.equal(await movementFilter.inputValue(), 'expense');
  } finally {
    await context.close();
  }
}

async function checkGuideWithoutOwnData(browserInstance) {
  const context = await browserInstance.newContext({
    viewport: { width: 1440, height: 960 },
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    observeErrors(page);
    await prepareOffline(page, context);
    const guideButton = page.locator('main').getByTestId('guide');
    await guideButton.click();
    await waitForStep(page, 1);
    await page.getByTestId('guide-finding').click();
    await waitForStep(page, 2);
    await assertLinkedMovements(page);
    await page.getByTestId('guide-next').click();
    await waitForStep(page, 3);
    await page.getByTestId('guide-amount').fill('12.50');
    await page.getByTestId('guide-confirm').click();
    await waitForStep(page, 4);
    await page.getByTestId('guide-own').click();
    await waitForClosed(page);
    await page.getByTestId('manual').waitFor({ state: 'visible' });
  } finally {
    await context.close();
  }
}

async function checkMobileGuide(browserInstance) {
  const context = await browserInstance.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    observeErrors(page);
    await prepareOffline(page, context);
    const viewport = await page.evaluate(() => ({ width: innerWidth, contentWidth: document.documentElement.scrollWidth }));
    assert.equal(viewport.width, 390);
    assert(viewport.contentWidth <= viewport.width, `mobile layout overflows at 390px: ${JSON.stringify(viewport)}`);

    const guideButton = page.locator('main').getByTestId('guide');
    await guideButton.click();
    const dialog = page.getByTestId('guide-dialog');
    await waitForStep(page, 1);
    await assertReducedMotion(dialog);
    await selectGuideLocale(page, 'fr-CA', 1);
    await page.getByTestId('guide-finding').click();
    await waitForStep(page, 2);
    await assertLinkedMovements(page);
    await page.getByTestId('guide-next').focus();
    await page.keyboard.press('Enter');
    await waitForStep(page, 3);
    await selectGuideLocale(page, 'es-MX', 3);
    await page.getByTestId('guide-amount').fill('12.50');
    assert.equal(await page.getByTestId('guide-confirm').isEnabled(), true);
    await capture(page, 'guia-movil');

    await page.getByTestId('guide-back').click();
    await waitForStep(page, 2);
    await assertLinkedMovements(page);
    await page.getByTestId('guide-next').click();
    await waitForStep(page, 3);
    const initialScroll = await page.evaluate(() => window.scrollY);
    await page.getByTestId('guide-exit').click();
    await waitForClosed(page);
    await assertRestoredFocusAndScroll(page, 'guide', initialScroll);
  } finally {
    await context.close();
  }
}

async function prepareOffline(page, context) {
  await page.goto(appUrl, { waitUntil: 'networkidle' });
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    return true;
  });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('language').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => navigator.onLine), false, 'guide must be exercised offline');
  await page.evaluate(async () => navigator.serviceWorker.ready.then(() => true));
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
}

async function selectGuideLocale(page, locale, expectedStep) {
  await page.getByTestId('guide-language').selectOption(locale);
  await page.waitForFunction(({ language, step }) => {
    const dialog = document.querySelector('[data-testid="guide-dialog"]');
    return document.documentElement.lang === language
      && dialog instanceof HTMLDialogElement
      && dialog.open
      && dialog.dataset.step === String(step);
  }, { language: locale, step: expectedStep });
  assert.equal(await page.getByTestId('guide-language').inputValue(), locale);
}

async function waitForStep(page, step) {
  await page.waitForFunction((expected) => {
    const dialog = document.querySelector('[data-testid="guide-dialog"]');
    return dialog instanceof HTMLDialogElement && dialog.open && dialog.dataset.step === String(expected);
  }, step);
}

async function waitForClosed(page) {
  await page.waitForFunction(() => {
    const dialog = document.querySelector('[data-testid="guide-dialog"]');
    return !dialog || (dialog instanceof HTMLDialogElement && !dialog.open);
  });
}

async function assertLinkedMovements(page) {
  const linked = page.locator('[data-testid="guide-dialog"] .ds-movement-row--linked');
  await linked.first().waitFor({ state: 'visible' });
  assert.equal(await linked.count(), 3, 'step 2 must show its three linked charges');
}

async function assertReducedMotion(dialog) {
  const milliseconds = await dialog.evaluate((element) => {
    const style = getComputedStyle(element);
    const durations = `${style.animationDuration},${style.transitionDuration}`;
    return durations.split(',').map((token) => {
      const value = Number.parseFloat(token);
      if (!Number.isFinite(value)) return Number.POSITIVE_INFINITY;
      return token.trim().endsWith('ms') ? value : value * 1000;
    });
  });
  assert(milliseconds.every((duration) => duration === 0), `reduced-motion dialog still animates: ${milliseconds}ms`);
  assert.equal(await dialog.evaluate(element => element.getAnimations({ subtree: true }).length), 0);
}

async function assertRestoredFocusAndScroll(page, triggerTestId, expectedScroll) {
  await page.waitForFunction((testId) => document.activeElement?.getAttribute('data-testid') === testId, triggerTestId);
  const scrollY = await page.evaluate(() => window.scrollY);
  assert.equal(scrollY, expectedScroll, 'guide must restore page scroll');
}

async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.screenshot({
    path: path.join(captureDirectory, `${name}.png`),
    animations: 'disabled',
    scale: 'css',
    fullPage: false,
  });
}

function observeErrors(page) {
  page.on('pageerror', (error) => browserErrors.push(error.message));
}
