import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const builderPath = path.join(projectRoot, 'scripts/pwa.mjs');
const appUrl = process.env.APP_URL ?? 'http://localhost:4176/herramientas/spendsift/';
const builderOnly = process.argv.includes('--builder-only');

await checkBuilder();
if (!builderOnly) {
  await checkServedApp();
  await checkVersionTransition();
}

console.log(builderOnly ? 'PWA builder checks passed.' : 'PWA checks passed.');

async function checkBuilder() {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'spendsift-pwa-builder-'));
  try {
    const fixtureDist = path.join(temporaryRoot, 'dist');
    await mkdir(path.join(fixtureDist, 'assets'), { recursive: true });
    await mkdir(path.join(fixtureDist, 'icons'), { recursive: true });
    const index = '<!doctype html><html><head><link rel="manifest" href="/herramientas/spendsift/manifest.webmanifest"></head><body><script type="module" src="/herramientas/spendsift/assets/app.js"></script></body></html>';
    await writeFile(path.join(fixtureDist, 'index.html'), index);
    await writeFile(path.join(fixtureDist, 'assets/app.js'), 'document.body.dataset.fixture = "v1";');
    await cp(path.join(projectRoot, 'public/icons'), path.join(fixtureDist, 'icons'), { recursive: true });

    runBuilder(fixtureDist);
    assert.equal(await readFile(path.join(fixtureDist, 'index.html'), 'utf8'), index, 'builder must leave index.html unchanged');

    const expectedDescriptions = {
      'manifest.webmanifest': 'Expense leak detector',
      'manifest.es-MX.webmanifest': 'Detector de fugas de gastos',
      'manifest.fr-CA.webmanifest': 'Détecteur de dépenses superflues',
    };
    for (const [fileName, description] of Object.entries(expectedDescriptions)) {
      const manifest = JSON.parse(await readFile(path.join(fixtureDist, fileName), 'utf8'));
      assert.equal(manifest.description, description);
      assert.equal(manifest.id, '/herramientas/spendsift/');
      assert.equal(manifest.start_url, '/herramientas/spendsift/');
      assert.equal(manifest.scope, '/herramientas/spendsift/');
      assert.equal(manifest.display, 'standalone');
      assert.deepEqual(manifest.icons.map(({ sizes, purpose }) => ({ sizes, purpose })), [
        { sizes: '192x192', purpose: 'any maskable' },
        { sizes: '512x512', purpose: 'any maskable' },
      ]);
    }

    const firstWorker = await readFile(path.join(fixtureDist, 'sw.js'), 'utf8');
    const firstCacheName = extractCacheName(firstWorker);
    const precache = extractPrecache(firstWorker);
    assert(precache.includes('/herramientas/spendsift/'), 'precache must include the route entry point');
    assert(precache.every((url) => url.startsWith('/herramientas/spendsift/')), 'precache must stay in the app route');
    assert(!precache.some((url) => url.endsWith('/sw.js')), 'service worker must not precache itself');
    assert.match(firstWorker, /request\.method !== 'GET'/);
    assert.match(firstWorker, /!PRECACHE_SET\.has\(url\.href\)/, 'only exact precache entries may be intercepted');
    assert.match(firstWorker, /cache\.match\(request, \{ ignoreVary: true \}\)/, 'same-origin precached assets must match Vite preview responses that vary by Origin');
    assert.match(firstWorker, /event\.data === 'SKIP_WAITING'/, 'worker must activate only after an explicit message');
    assert.doesNotMatch(firstWorker, /await self\.skipWaiting\(\);/, 'install must not automatically activate a new version');

    await writeFile(path.join(fixtureDist, 'assets/app.js'), 'document.body.dataset.fixture = "v2";');
    runBuilder(fixtureDist);
    const secondWorker = await readFile(path.join(fixtureDist, 'sw.js'), 'utf8');
    assert.notEqual(extractCacheName(secondWorker), firstCacheName, 'cache version must change when precached content changes');

    const configuredDist = path.join(temporaryRoot, 'configured-dist');
    await mkdir(path.join(configuredDist, 'icons'), { recursive: true });
    await writeFile(path.join(configuredDist, 'index.html'), '<link rel="manifest" href="manifest.webmanifest">');
    await cp(path.join(projectRoot, 'public/icons'), path.join(configuredDist, 'icons'), { recursive: true });
    runBuilder(configuredDist, { PWA_BASE: '/custom/tools/spendsift/' });
    const configuredManifest = JSON.parse(await readFile(path.join(configuredDist, 'manifest.webmanifest'), 'utf8'));
    assert.equal(configuredManifest.scope, '/custom/tools/spendsift/', 'relative manifest href must use configurable PWA_BASE');
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function checkServedApp() {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const observedRequests = [];
    page.on('request', (request) => observedRequests.push({
      url: request.url(),
      body: request.postData() ?? '',
    }));

    await page.goto(appUrl, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('add').waitFor({ state: 'visible' });

    const initialManifest = await readActiveManifest(page);
    const basePath = new URL(initialManifest.href).pathname.replace(/manifest\.webmanifest$/, '');
    assert.equal(initialManifest.manifest.scope, basePath);
    assert.equal(initialManifest.manifest.start_url, basePath);
    assert.equal(initialManifest.manifest.display, 'standalone');
    assert.equal(initialManifest.manifest.description, 'Expense leak detector');
    assert.equal(initialManifest.manifest.id, basePath);

    await verifyManifestIconResponses(page, initialManifest.manifest);
    const appleIconPath = await page.locator('link[rel~="apple-touch-icon"]').evaluate((element) => element.href);
    const appleIcon = await page.evaluate(async (href) => {
      const response = await fetch(href);
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { ok: response.ok, header: Array.from(bytes.slice(0, 24)) };
    }, appleIconPath);
    assert(appleIcon.ok, 'Apple touch icon must be served');
    assert.deepEqual(pngSize(appleIcon.header), [180, 180]);

    for (const [locale, description] of [
      ['en-CA', 'Expense leak detector'],
      ['es-MX', 'Detector de fugas de gastos'],
      ['fr-CA', 'Détecteur de dépenses superflues'],
    ]) {
      await page.getByTestId('language').selectOption(locale);
      await page.waitForFunction((expectedLocale) => {
        const href = document.querySelector('link[rel~="manifest"]')?.href ?? '';
        const expectedName = expectedLocale === 'en-CA' ? 'manifest.webmanifest' : `manifest.${expectedLocale}.webmanifest`;
        return href.endsWith(expectedName);
      }, locale);
      const localizedHref = await page.locator('link[rel~="manifest"]').evaluate((element) => element.href);
      const localized = await page.evaluate(async (href) => {
        const response = await fetch(href);
        return { ok: response.ok, body: await response.json() };
      }, localizedHref);
      assert(localized.ok, `localized ${locale} manifest must load`);
      assert.equal(localized.body.description, description);
    }
    await page.getByTestId('language').selectOption('en-CA');

    await waitForController(page);
    await page.evaluate(async () => navigator.serviceWorker.ready);
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
    assert.equal(new URL(scope).pathname, basePath, 'service worker scope must match only the application route');
    const cacheInspection = await inspectCaches(page);
    assert(cacheInspection.cacheNames.some((name) => name.startsWith('spendsift-')), 'app shell cache must be present');
    assert(cacheInspection.keys.every((key) => new URL(key).pathname.startsWith(basePath)), 'cache keys must stay within app route');

    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('add').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => navigator.onLine), false);
    await page.getByTestId('language').selectOption('fr-CA');
    await page.locator('.brand').getByText('Détecteur de dépenses superflues', { exact: true }).waitFor({ state: 'visible' });
    const offlineFrench = await page.evaluate(async () => {
      const href = document.querySelector('link[rel~="manifest"]').href;
      const response = await fetch(href);
      return { ok: response.ok, manifest: await response.json() };
    });
    assert(offlineFrench.ok, 'localized manifest must load offline after preparation');
    assert.equal(offlineFrench.manifest.description, 'Détecteur de dépenses superflues');
    await page.getByTestId('install').click();
    const offlineStatus = page.getByTestId('pwa-offline-status');
    await offlineStatus.waitFor({ state: 'visible' });
    assert.equal(await offlineStatus.innerText(), 'L’accès hors ligne est prêt.');
    await page.getByRole('button', { name: 'Fermer' }).click();
    await context.setOffline(false);

    await checkInstallPrompt(browser);
    await checkIosGuide(browser, appUrl);

    await page.getByTestId('language').selectOption('en-CA');
    const sentinel = `PWA-PRIVATE-${Date.now()}`;
    await page.getByTestId('add').click();
    await page.getByTestId('manual').click();
    await page.getByTestId('description').fill(sentinel);
    await page.getByTestId('amount').fill('123.45');
    await page.getByTestId('save-row').click();
    await page.getByText(sentinel, { exact: true }).waitFor({ state: 'visible' });

    assert(!observedRequests.some(({ url, body }) => `${url}\n${body}`.includes(sentinel)), 'user transaction data must not be sent over the network');
    const afterSave = await inspectCaches(page);
    assert(!afterSave.keys.some((key) => key.includes(sentinel)), 'user transaction data must not appear in cache keys');
    assert(!afterSave.cacheBodies.some((body) => body.includes(sentinel)), 'user transaction data must not appear in Cache Storage');

    await context.close();
  } finally {
    await browser.close();
  }
}

async function checkInstallPrompt(browser) {
  const context = await browser.newContext({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  });
  try {
    const page = await context.newPage();
    await page.goto(appUrl, { waitUntil: 'domcontentloaded' });
    const installButton = page.getByTestId('install');
    await installButton.waitFor({ state: 'visible' });
    await page.evaluate(() => {
      const event = new Event('beforeinstallprompt', { cancelable: true });
      Object.defineProperties(event, {
        prompt: { value: async () => { window.__pwaPromptCalled = true; } },
        userChoice: { value: Promise.resolve({ outcome: 'accepted', platform: 'web' }) },
      });
      window.dispatchEvent(event);
    });
    assert.equal(await page.evaluate(() => window.__pwaPromptCalled ?? false), false, 'install prompt must wait for a user gesture');
    await installButton.click();
    await page.waitForFunction(() => window.__pwaPromptCalled === true);
    assert.equal(await installButton.getAttribute('aria-label'), 'Installed');
  } finally {
    await context.close();
  }
}

async function checkIosGuide(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('install').click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ state: 'visible' });
    assert.match(await dialog.innerText(), /Share, then Add to Home Screen/);
  } finally {
    await context.close();
  }
}

async function checkVersionTransition() {
  const sourceDist = path.join(projectRoot, 'dist');
  try {
    await readFile(path.join(sourceDist, 'index.html'));
  } catch {
    throw new Error('The real v1→v2 update test needs the parent-built dist/index.html. It is missing. Build dist first, then rerun this check.');
  }

  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'spendsift-pwa-update-'));
  const stageOne = path.join(temporaryRoot, 'v1');
  const stageTwo = path.join(temporaryRoot, 'v2');
  let server;
  let browser;
  let context;
  try {
    await cp(sourceDist, stageOne, { recursive: true });
    runBuilder(stageOne);
    await cp(stageOne, stageTwo, { recursive: true });
    const v2Index = path.join(stageTwo, 'index.html');
    await writeFile(v2Index, `${await readFile(v2Index, 'utf8')}\n<!-- pwa-transition-v2 -->\n`);
    runBuilder(stageTwo);

    const basePath = readBaseFromIndex(await readFile(path.join(stageOne, 'index.html'), 'utf8'));
    let activeDirectory = stageOne;
    server = await startStaticServer(basePath, () => activeDirectory);
    const serverAddress = server.address();
    const transitionUrl = `http://127.0.0.1:${serverAddress.port}${basePath}`;
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext();

    const pageOne = await context.newPage();
    await pageOne.goto(transitionUrl, { waitUntil: 'domcontentloaded' });
    await pageOne.getByTestId('add').waitFor({ state: 'visible' });
    await waitForController(pageOne);
    await pageOne.evaluate(async () => navigator.serviceWorker.ready);

    const pageTwo = await context.newPage();
    await pageTwo.addInitScript(() => {
      window.__controllerChangeCount = 0;
      navigator.serviceWorker?.addEventListener('controllerchange', () => {
        window.__controllerChangeCount += 1;
      });
    });
    let pageTwoNavigations = 0;
    pageTwo.on('framenavigated', (frame) => {
      if (frame === pageTwo.mainFrame()) pageTwoNavigations += 1;
    });
    await pageTwo.goto(transitionUrl, { waitUntil: 'domcontentloaded' });
    await pageTwo.getByTestId('add').waitFor({ state: 'visible' });
    await waitForController(pageTwo);
    const pageTwoNavigationBaseline = pageTwoNavigations;
    const pageTwoControllerBaseline = await pageTwo.evaluate(() => window.__controllerChangeCount);

    const sentinel = `PWA-UPDATE-DATA-${Date.now()}`;
    await pageOne.getByTestId('add').click();
    await pageOne.getByTestId('manual').click();
    await pageOne.getByTestId('description').fill(sentinel);
    await pageOne.getByTestId('amount').fill('7.25');
    await pageOne.getByTestId('save-row').click();
    await pageOne.getByText(sentinel, { exact: true }).waitFor({ state: 'visible' });

    await pageOne.getByTestId('language').selectOption('en-CA');
    activeDirectory = stageTwo;
    await pageOne.evaluate(async () => (await navigator.serviceWorker.ready).update());
    await pageOne.getByTestId('pwa-update').waitFor({ state: 'visible' });
    assert((await pageOne.getByTestId('pwa-update').innerText()).includes('Reloading will clear this session’s data.'), 'update notice must warn when the session has data');

    for (const [locale, expectedNotice, expectedWarning, expectedReload, expectedLater] of [
      ['en-CA', 'A new version of SpendSift is ready.', 'Reloading will clear this session’s data.', 'Reload', 'Later'],
      ['es-MX', 'Hay una nueva versión de SpendSift.', 'Al recargar se borrarán los datos de esta sesión.', 'Recargar', 'Después'],
      ['fr-CA', 'Une nouvelle version de SpendSift est prête.', 'Le rechargement effacera les données de cette session.', 'Recharger', 'Plus tard'],
    ]) {
      await pageOne.getByTestId('language').selectOption(locale);
      const notice = pageOne.getByTestId('pwa-update');
      await notice.getByText(expectedNotice, { exact: true }).waitFor({ state: 'visible' });
      const noticeText = await notice.innerText();
      assert(noticeText.includes(expectedWarning), `${locale} update notice must localize the data warning`);
      await notice.getByRole('button', { name: expectedReload }).waitFor({ state: 'visible' });
      await notice.getByRole('button', { name: expectedLater }).waitFor({ state: 'visible' });
    }
    await pageOne.getByTestId('language').selectOption('en-CA');
    await pageTwo.getByTestId('pwa-update').waitFor({ state: 'visible' });
    await pageTwo.getByRole('button', { name: 'Later' }).click();
    await pageTwo.getByTestId('pwa-update').waitFor({ state: 'hidden' });

    const reloadNavigation = pageOne.waitForNavigation({ waitUntil: 'domcontentloaded' });
    await pageOne.getByRole('button', { name: 'Reload' }).click();
    await reloadNavigation;
    await pageOne.getByTestId('add').waitFor({ state: 'visible' });
    await pageTwo.waitForFunction((baseline) => window.__controllerChangeCount > baseline, pageTwoControllerBaseline);
    assert.equal(pageTwoNavigations, pageTwoNavigationBaseline, 'accepting the update in one tab must not reload another tab');
    assert.equal(await pageTwo.getByTestId('pwa-update').isVisible(), false, 'Later must remain respected in the other tab');

    const v2CachedEntry = await pageOne.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      const names = await caches.keys();
      const currentCacheName = names.find((name) => name.startsWith('spendsift-'));
      if (!currentCacheName) return '';
      const cache = await caches.open(currentCacheName);
      const response = await cache.match(new URL(registration.scope).href);
      return response ? response.text() : '';
    });
    assert(v2CachedEntry.includes('pwa-transition-v2'), 'accepted update must activate the v2 app shell');
  } finally {
    await context?.close();
    await browser?.close();
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

function runBuilder(distPath, env = {}) {
  const result = spawnSync(process.execPath, [builderPath], {
    cwd: projectRoot,
    encoding: 'utf8',
    env: { ...process.env, PWA_DIST: distPath, ...env },
  });
  assert.equal(result.status, 0, `PWA builder failed\n${result.stdout}\n${result.stderr}`);
}

async function readActiveManifest(page) {
  const href = await page.locator('link[rel~="manifest"]').evaluate((element) => element.href);
  const result = await page.evaluate(async (manifestHref) => {
    const response = await fetch(manifestHref);
    return { ok: response.ok, manifest: await response.json() };
  }, href);
  assert(result.ok, `manifest request failed for ${href}`);
  return { href, manifest: result.manifest };
}

async function verifyManifestIconResponses(page, manifest) {
  for (const icon of manifest.icons) {
    const response = await page.evaluate(async (src) => {
      const result = await fetch(src);
      const bytes = new Uint8Array(await result.arrayBuffer());
      return { ok: result.ok, header: Array.from(bytes.slice(0, 24)) };
    }, icon.src);
    assert(response.ok, `manifest icon must load: ${icon.src}`);
    assert.deepEqual(pngSize(response.header), icon.sizes.split('x').map(Number));
  }
}

async function inspectCaches(page) {
  return page.evaluate(async () => {
    const cacheNames = await caches.keys();
    const keys = [];
    const cacheBodies = [];
    for (const name of cacheNames) {
      const cache = await caches.open(name);
      const requests = await cache.keys();
      for (const request of requests) {
        keys.push(request.url);
        const response = await cache.match(request);
        if (response) cacheBodies.push(await response.text());
      }
    }
    return { cacheNames, keys, cacheBodies };
  });
}

async function waitForController(page) {
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), null, { timeout: 30000 });
}

function pngSize(buffer) {
  const bytes = Buffer.from(buffer);
  assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a', 'icon must be a PNG');
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

function extractCacheName(worker) {
  return worker.match(/const CACHE_NAME = "([^"]+)";/)?.[1] ?? '';
}

function extractPrecache(worker) {
  const value = worker.match(/const PRECACHE_URLS = (\[[\s\S]*?\]);/)?.[1];
  assert(value, 'service worker must expose an exact precache list');
  return JSON.parse(value);
}

function readBaseFromIndex(html) {
  const href = html.match(/<link\b[^>]*\brel=["']manifest["'][^>]*\bhref=["']([^"']+)/i)?.[1]
    ?? html.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["']manifest["']/i)?.[1];
  assert(href, 'built index.html must include the manifest link');
  const url = new URL(href, 'http://spendsift.invalid/herramientas/spendsift/');
  const base = url.pathname.replace(/manifest\.webmanifest$/, '');
  assert.notEqual(base, '/', 'test app must use a route-limited base');
  return base.endsWith('/') ? base : `${base}/`;
}

async function startStaticServer(basePath, getDirectory) {
  const server = createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url ?? '/', 'http://localhost');
      if (!requestUrl.pathname.startsWith(basePath)) {
        response.writeHead(404).end();
        return;
      }
      let relative = decodeURIComponent(requestUrl.pathname.slice(basePath.length));
      if (!relative || relative.endsWith('/')) relative = `${relative}index.html`;
      const root = path.resolve(getDirectory());
      const target = path.resolve(root, relative);
      if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
        response.writeHead(404).end();
        return;
      }
      const body = await readFile(target);
      const extension = path.extname(target).toLowerCase();
      response.setHeader('Content-Type', contentType(extension));
      response.setHeader('Cache-Control', extension === '.js' && target.endsWith(`${path.sep}sw.js`) ? 'no-cache' : 'no-store');
      if (extension === '.js' && target.endsWith(`${path.sep}sw.js`)) {
        response.setHeader('Service-Worker-Allowed', basePath);
      }
      response.writeHead(200).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server;
}

function contentType(extension) {
  return ({
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ico': 'image/x-icon',
  })[extension] ?? 'application/octet-stream';
}
