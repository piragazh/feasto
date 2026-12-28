/**
 * MealDrop Service Worker
 * ======================
 * Caching policy:
 *
 * CACHED (safe to serve stale + revalidate):
 *   - Versioned static assets: /assets/* (JS/CSS bundles with content hashes)
 *   - Static images served from /assets/*
 *   - Google Fonts and CDN font files
 *
 * NEVER CACHED (always network-first, fail hard if offline):
 *   - /api/*              — all backend API calls
 *   - /getManifest        — dynamic PWA manifest
 *   - checkout routes     — real-money flows must be fresh
 *   - POS routes          — always from the network; /POSDashboard, /WaiterApp and /DriverApp have a copy
 *                           for when there is no connection (see TILL below)
 *   - admin/kitchen routes — operational, must be fresh
 *
 * UPDATE STRATEGY:
 *   - New SW activates immediately (skipWaiting)
 *   - Notifies all open clients so they can soft-reload
 *   - Clients listen for the 'SW_UPDATE_AVAILABLE' message and decide
 *     whether to reload based on route context (see pwa-lifecycle.js)
 *
 * OFFLINE SUPPORT:
 *   - Partial: app shell / menu browsing only
 *   - Payment / order submission / admin will fail offline — this is correct
 *   - TILL: the page and code of /POSDashboard (/WaiterApp, /DriverApp) are kept on the device, so a tablet
 *     that restarts during an outage can still open the till (it opens from its own
 *     saved data - src/lib/tillOffline.js). The network is always tried first.
 *   - Media screens: the players send the list of images/videos they are showing
 *     (SET_MEDIA_URLS / PRECACHE_URLS). Those files are kept in MEDIA_CACHE and
 *     served cache-first, with byte-range support so cached videos can play.
 *
 * PICTURES (IMAGE_CACHE):
 *   - Public uploaded/external images (menu items, logos, categories) are kept
 *     on the device and served cache-first. Upload URLs are unique per file, so
 *     a cached copy never goes stale; anything older than 30 days is refreshed
 *     quietly in the background. Some storage (old supabase.co uploads) sends
 *     `no-cache`, which made the browser re-check every photo on every load.
 *   - URLs carrying ?md_thumb=1 (POS / kiosk tiles) are shrunk once to a small
 *     WebP before storing - a 1 MB PNG becomes ~30 KB and decodes instantly.
 *     The marker is stripped before the request goes to the server.
 *   - POS / kiosk send their menu's picture list (PRECACHE_IMAGES) so every
 *     tile is ready before staff open the category.
 *   - Private / signed URLs are never stored.
 */

const CACHE_VERSION = 'v1';
const STATIC_CACHE = `mealdrop-static-${CACHE_VERSION}`;
const FONT_CACHE   = `mealdrop-fonts-${CACHE_VERSION}`;
const MEDIA_CACHE  = 'mealdrop-media-v1';
const IMAGE_CACHE  = 'mealdrop-images-v1';
const IMAGE_MAX_ENTRIES = 1500;
const IMAGE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const THUMB_MAX_PX = 600;
const DEV_LOG = false;
const TILL_SHELL = '/__till__';
const TILL_WAIT_MS = 8000;

// URLs currently held in MEDIA_CACHE (rebuilt whenever the worker starts)
const mediaUrls = new Set();
const mediaIndexReady = caches.open(MEDIA_CACHE)
  .then((cache) => cache.keys())
  .then((keys) => keys.forEach((k) => mediaUrls.add(k.url)))
  .catch(() => {});

// Routes that must NEVER be served from cache
const NEVER_CACHE_PATTERNS = [
  /^\/api\//,
  /\/getManifest/,
  /^\/Checkout/i,
  /^\/POSDashboard/i,
  /^\/WaiterApp/i,
  /^\/DriverApp/i,
  /^\/KioskDashboard/i,
  /^\/KitchenDisplay/i,
  /^\/TabletDashboard/i,
  /^\/AdminDashboard/i,
  /^\/AdminRestaurants/i,
  /^\/SuperAdmin/i,
  /^\/RestaurantDashboard/i,
  /^\/CustomerDisplay/i,
];

const isNeverCache = (url) => {
  const path = new URL(url).pathname;
  return NEVER_CACHE_PATTERNS.some((p) => p.test(path));
};

// The waiters' and drivers' phones too: one page (index.html) opens all three, whichever address asked for it.
const isTillPage = (url) => /^\/(POSDashboard|WaiterApp|DriverApp)\/?$/i.test(new URL(url).pathname);

const isVersionedAsset = (url) => {
  // Vite outputs hashed filenames: /assets/index-Abc123.js
  return new URL(url).pathname.startsWith('/assets/');
};

const isFontRequest = (url) => {
  return /fonts\.(googleapis|gstatic)\.com/.test(url) ||
         /\.(woff2?|ttf|otf|eot)(\?|$)/.test(new URL(url).pathname);
};

// ─── Install ──────────────────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  // Activate immediately — don't wait for old clients to close
  self.skipWaiting();

  if (DEV_LOG) {
    console.log('[SW] install — activating immediately');
  }
});

// ─── Activate ─────────────────────────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Delete any caches from previous versions
      const allKeys = await caches.keys();
      const oldKeys = allKeys.filter(
        (k) => k.startsWith('mealdrop-') && k !== STATIC_CACHE && k !== FONT_CACHE && k !== MEDIA_CACHE && k !== IMAGE_CACHE
      );
      await Promise.all(oldKeys.map((k) => caches.delete(k)));

      // Also delete legacy cache names from the old `functions/serviceWorker` reference impl
      if (allKeys.includes('tablet-dashboard-v1')) {
        await caches.delete('tablet-dashboard-v1');
      }

      // Take control of all open clients immediately
      await self.clients.claim();

      // Notify all open tabs that a new SW has taken over
      const clients = await self.clients.matchAll({ type: 'window' });
      clients.forEach((client) => {
        client.postMessage({ type: 'SW_UPDATE_AVAILABLE' });
      });
    })()
  );
});

// ─── Fetch ────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only handle GET requests
  if (request.method !== 'GET') return;

  // Skip chrome-extension and non-http requests
  if (!request.url.startsWith('http')) return;

  // ── Media-screen files: served from MEDIA_CACHE when we have them ──────────
  if (mediaUrls.has(request.url)) {
    event.respondWith(serveMedia(request));
    return;
  }

  // ── Pictures: device copy first (see PICTURES above) ─────────────────────────
  // Checked before the never-cache rule: public upload links live under
  // /api/apps/<id>/files/public/..., which that rule would otherwise skip.
  if (isCacheableImage(request)) {
    event.respondWith(serveImage(request, event));
    return;
  }

  // ── The till's page: network first, the kept copy only when that fails ────────
  if (request.mode === 'navigate' && isTillPage(request.url)) {
    event.respondWith(serveTillPage(request, event));
    return;
  }

  // ── Never-cache routes: always go to network ──────────────────────────────
  if (isNeverCache(request.url)) {
    // Pass through — do NOT intercept. Let the browser handle it natively.
    return;
  }

  // ── Versioned Vite assets: cache-first (they have content-hash filenames) ──
  if (isVersionedAsset(request.url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      })
    );
    return;
  }

  // ── Fonts: cache-first with long TTL (fonts don't change) ─────────────────
  if (isFontRequest(request.url)) {
    event.respondWith(
      caches.open(FONT_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      })
    );
    return;
  }

  // ── Navigation requests (HTML): network-first, fall back to cached index ──
  // The latest app shell is saved on every successful load so pages such as
  // /MediaScreen can start after a reboot even while the internet is down.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => (await caches.match('/index.html')) || Response.error())
    );
    return;
  }

  // ── Everything else: network-only (don't cache API responses, manifests, etc.) ──
  // Intentional: we do not intercept, letting the browser handle normally.
});

// ─── The till's page ──────────────────────────────────────────────────────────

async function keepTillShell(response) {
  if (!response.ok || !/text\/html/i.test(response.headers.get('Content-Type') || '')) return;
  const cache = await caches.open(STATIC_CACHE);
  await cache.put(TILL_SHELL, new Response(await response.blob(), { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
}

async function serveTillPage(request, event) {
  const network = fetch(request);
  event.waitUntil(network.then((r) => keepTillShell(r.clone())).catch(() => {}));
  const cache = await caches.open(STATIC_CACHE);
  const kept = await cache.match(TILL_SHELL);
  if (!kept) return network;
  try {
    // A connection that is up but going nowhere must not hold the till.
    const response = await Promise.race([
      network,
      new Promise((_, reject) => setTimeout(() => reject(new Error('slow')), TILL_WAIT_MS)),
    ]);
    return response.status >= 500 ? kept : response;
  } catch {
    return kept;
  }
}

/** The open till names its code files: keep any not stored yet, and the page with them. */
async function keepTill(urls) {
  const cache = await caches.open(STATIC_CACHE);
  for (const url of urls || []) {
    try {
      if (typeof url !== 'string' || new URL(url).origin !== self.location.origin || !isVersionedAsset(url)) continue;
      if (!(await cache.match(url))) await cache.add(url);
    } catch {}
  }
  try { await keepTillShell(await fetch('/POSDashboard', { cache: 'no-cache' })); } catch {}
}

// ─── Picture cache ────────────────────────────────────────────────────────────

const PRIVATE_URL = /\/private\/|[?&](token|signature|sig|x-amz-[a-z-]+|expires|se|sp)=/i;
const PUBLIC_FILE_PATH = /\/files\/(mp\/)?public\//;

function isPublicImageUrl(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  if (PRIVATE_URL.test(u.pathname + u.search)) return false;
  // Same-origin: only public upload links (app assets are handled elsewhere).
  if (u.origin === self.location.origin) return PUBLIC_FILE_PATH.test(u.pathname);
  return true;
}

function isCacheableImage(request) {
  return request.destination === 'image' && isPublicImageUrl(request.url);
}

/** The real address to download: the ?md_thumb=1 marker is ours, not the server's. */
function splitThumb(url) {
  const u = new URL(url);
  const thumb = u.searchParams.get('md_thumb') === '1';
  if (thumb) u.searchParams.delete('md_thumb');
  return { thumb, networkUrl: u.toString() };
}

async function shrinkImage(blob) {
  try {
    if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') return blob;
    if (blob.size < 60 * 1024 || /svg|gif/i.test(blob.type)) return blob;
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, THUMB_MAX_PX / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const out = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
    return out.size > 0 && out.size < blob.size ? out : blob;
  } catch {
    return blob; // never lose a picture over a resize problem
  }
}

/**
 * Download a picture and store it. Uses a CORS request (all our image hosts
 * allow it) so the stored copy is a normal response - opaque copies would
 * each count as megabytes against the device's storage limit.
 * Returns the stored response, or null if it could not be stored.
 */
async function fetchAndStoreImage(cacheKey) {
  const { thumb, networkUrl } = splitThumb(cacheKey);
  const res = await fetch(networkUrl, { mode: 'cors', credentials: 'omit', redirect: 'follow' });
  if (!res.ok) return null;
  let blob = await res.blob();
  if (!blob.size || blob.size > IMAGE_MAX_BYTES) return null;
  if (thumb) blob = await shrinkImage(blob);
  const headers = new Headers({
    'Content-Type': blob.type || res.headers.get('Content-Type') || 'image/*',
    'X-SW-Cached-At': String(Date.now()),
  });
  const stored = new Response(blob, { status: 200, headers });
  const cache = await caches.open(IMAGE_CACHE);
  await cache.put(cacheKey, stored.clone());
  trimImageCacheSoon();
  return stored;
}

async function serveImage(request, event) {
  const cacheKey = request.url;
  try {
    const cache = await caches.open(IMAGE_CACHE);
    const cached = await cache.match(cacheKey);
    if (cached) {
      const at = Number(cached.headers.get('X-SW-Cached-At') || 0);
      if (Date.now() - at > IMAGE_MAX_AGE_MS) {
        event.waitUntil(fetchAndStoreImage(cacheKey).catch(() => {}));
      }
      return cached;
    }
    const stored = await fetchAndStoreImage(cacheKey);
    if (stored) return stored;
  } catch { /* fall through to a plain request */ }
  // Host refused CORS or storage failed: show the picture normally, uncached.
  const { networkUrl } = splitThumb(cacheKey);
  return fetch(networkUrl, { mode: 'no-cors', credentials: 'omit' });
}

let trimTimer = null;
function trimImageCacheSoon() {
  if (trimTimer) return;
  trimTimer = setTimeout(async () => {
    trimTimer = null;
    try {
      const cache = await caches.open(IMAGE_CACHE);
      const keys = await cache.keys();
      const extra = keys.length - IMAGE_MAX_ENTRIES;
      for (let i = 0; i < extra; i++) await cache.delete(keys[i]); // oldest first
    } catch {}
  }, 5000);
}

async function precacheImages(urls) {
  const list = [...new Set((urls || []).filter((u) => typeof u === 'string' && isPublicImageUrl(u)))];
  const cache = await caches.open(IMAGE_CACHE);
  let i = 0;
  // A few at a time: fast on good Wi-Fi without starving the till's API calls.
  const worker = async () => {
    while (i < list.length) {
      const url = list[i++];
      try {
        if (await cache.match(url)) continue;
        await fetchAndStoreImage(url);
      } catch {}
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

// ─── Media-screen cache ───────────────────────────────────────────────────────

async function serveMedia(request) {
  try {
    const cache = await caches.open(MEDIA_CACHE);
    const cached = await cache.match(request.url);
    if (!cached) return fetch(request);

    const range = request.headers.get('range');
    if (!range) return cached;

    // Opaque (cross-origin, no CORS) entries can't be sliced: prefer the network,
    // fall back to the whole cached file.
    if (cached.type === 'opaque') {
      try { return await fetch(request); } catch { return cached; }
    }

    const blob = await cached.blob();
    const size = blob.size;
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    let start = match && match[1] !== '' ? parseInt(match[1], 10) : 0;
    let end = match && match[2] !== '' ? parseInt(match[2], 10) : size - 1;
    if (match && match[1] === '' && match[2] !== '') {
      // suffix range: last N bytes
      start = Math.max(0, size - parseInt(match[2], 10));
      end = size - 1;
    }
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    end = Math.min(end, size - 1);
    return new Response(blob.slice(start, end + 1), {
      status: 206,
      statusText: 'Partial Content',
      headers: {
        'Content-Type': cached.headers.get('Content-Type') || blob.type || 'application/octet-stream',
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes',
      },
    });
  } catch (err) {
    return fetch(request);
  }
}

async function cacheMediaUrl(cache, url) {
  if (mediaUrls.has(url)) return;
  let response = null;
  try {
    response = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!response.ok) response = null;
  } catch { response = null; }
  if (!response) {
    try { response = await fetch(url, { mode: 'no-cors', credentials: 'omit' }); } catch { response = null; }
  }
  if (!response || (response.type !== 'opaque' && !response.ok)) return;
  await cache.put(url, response);
  mediaUrls.add(url);
}

async function syncMediaCache(urls, prune) {
  await mediaIndexReady;
  const wanted = new Set((urls || []).filter((u) => typeof u === 'string' && u.startsWith('http')));
  const cache = await caches.open(MEDIA_CACHE);

  // Download sequentially — cheap signage players have little bandwidth/memory
  for (const url of wanted) {
    try { await cacheMediaUrl(cache, url); } catch {}
  }

  if (prune) {
    const keys = await cache.keys();
    for (const req of keys) {
      if (!wanted.has(req.url)) {
        await cache.delete(req);
        mediaUrls.delete(req.url);
      }
    }
  }
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SET_MEDIA_URLS') {
    event.waitUntil(syncMediaCache(data.urls, true));
  } else if (data.type === 'PRECACHE_URLS') {
    event.waitUntil(syncMediaCache(data.urls, false));
  } else if (data.type === 'KEEP_TILL') {
    event.waitUntil(keepTill(data.urls));
  } else if (data.type === 'PRECACHE_IMAGES') {
    event.waitUntil(precacheImages(data.urls));
  } else if (data.type === 'CLEAR_IMAGE_CACHE') {
    event.waitUntil(caches.delete(IMAGE_CACHE));
  } else if (data.type === 'CLEAR_MEDIA_CACHE') {
    mediaUrls.clear();
    event.waitUntil(caches.delete(MEDIA_CACHE));
  }
});
