import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDirectory = path.resolve(process.env.PWA_DIST ?? path.join(projectRoot, 'dist'));
const defaultBase = normalizeBase(process.env.PWA_BASE ?? '/herramientas/spendsift/');

const locales = {
  'en-CA': {
    name: 'SpendSift',
    description: 'Expense leak detector',
  },
  'es-MX': {
    name: 'SpendSift',
    description: 'Detector de fugas de gastos',
  },
  'fr-CA': {
    name: 'SpendSift',
    description: 'Détecteur de dépenses superflues',
  },
};

const indexPath = path.join(distDirectory, 'index.html');
const indexHtml = await readFile(indexPath, 'utf8');
const manifestHref = findManifestHref(indexHtml);
if (!manifestHref) {
  throw new Error(`No manifest link ending in manifest.webmanifest was found in ${indexPath}`);
}

const base = getBaseFromManifestHref(manifestHref, defaultBase);
const manifestFiles = new Map();
for (const [locale, copy] of Object.entries(locales)) {
  const manifest = {
    id: base,
    name: copy.name,
    short_name: copy.name,
    description: copy.description,
    lang: locale,
    start_url: base,
    scope: base,
    display: 'standalone',
    background_color: '#000000',
    theme_color: '#000000',
    icons: [
      {
        src: `${base}icons/icon-192-maskable.png`,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any maskable',
      },
      {
        src: `${base}icons/icon-512-maskable.png`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any maskable',
      },
    ],
  };
  const fileName = locale === 'en-CA' ? 'manifest.webmanifest' : `manifest.${locale}.webmanifest`;
  const content = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(path.join(distDirectory, fileName), content, 'utf8');
  manifestFiles.set(fileName, Buffer.from(content));
}

const files = await listFiles(distDirectory);
const precache = [];
const digest = createHash('sha256');
for (const filePath of files) {
  const relative = path.relative(distDirectory, filePath).split(path.sep).join('/');
  if (relative === 'sw.js' || relative.endsWith('.map')) continue;

  const url = relative === 'index.html' ? base : `${base}${relative}`;
  const content = manifestFiles.get(relative) ?? await readFile(filePath);
  precache.push(url);
  digest.update(url).update('\0').update(content).update('\0');
}
precache.sort();

if (!precache.includes(base)) {
  throw new Error('The exact precache must contain the app entry point at the configured base URL');
}

const contentVersion = digest.digest('hex');
const cachePrefix = `spendsift-${createHash('sha256').update(base).digest('hex').slice(0, 10)}-`;
const serviceWorker = createServiceWorker({ base, cachePrefix, contentVersion, precache });
await writeFile(path.join(distDirectory, 'sw.js'), serviceWorker, 'utf8');

function normalizeBase(value) {
  let pathname = String(value).trim();
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  pathname = pathname.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  const segments = pathname.split('/').filter(Boolean);
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new Error(`PWA base must not contain dot segments: ${value}`);
  }
  pathname = segments.length ? `/${segments.join('/')}/` : '/';
  if (pathname === '/') {
    throw new Error('PWA base cannot be / because the service worker must stay within this app route');
  }
  return pathname;
}

function findManifestHref(html) {
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const link of links) {
    const rel = link.match(/\brel\s*=\s*["']?([^\s"'>]+)/i)?.[1]?.toLowerCase();
    if (rel !== 'manifest') continue;
    const href = link.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    if (href && /manifest\.webmanifest(?:[?#].*)?$/i.test(href)) return href.replaceAll('&amp;', '&');
  }
  return null;
}

function getBaseFromManifestHref(href, relativeBase) {
  const origin = 'https://spendsift.invalid';
  const baseUrl = new URL(relativeBase, origin);
  const manifestUrl = new URL(href, baseUrl);
  if (!manifestUrl.pathname.endsWith('/manifest.webmanifest')) {
    throw new Error(`Manifest href must resolve to a manifest.webmanifest path: ${href}`);
  }
  if (manifestUrl.search || manifestUrl.hash) {
    throw new Error(`Manifest href must not include a query string or fragment: ${href}`);
  }
  return normalizeBase(manifestUrl.pathname.slice(0, -'manifest.webmanifest'.length));
}

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(fullPath));
    else if (entry.isFile()) files.push(fullPath);
  }
  return files.sort();
}

function createServiceWorker({ base, cachePrefix, contentVersion, precache }) {
  const cacheName = `${cachePrefix}${contentVersion}`;
  return `/* SpendSift offline shell. Content version ${contentVersion}. */
const APP_SCOPE = ${JSON.stringify(base)};
const CACHE_PREFIX = ${JSON.stringify(cachePrefix)};
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precache, null, 2)};
const PRECACHE_SET = new Set(PRECACHE_URLS.map((path) => new URL(path, self.location.origin).href));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(PRECACHE_URLS);
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(APP_SCOPE)) return;
  if (url.search || url.hash || !PRECACHE_SET.has(url.href)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request, { ignoreVary: true });
    return cached ?? fetch(request);
  })());
});
`;
}
