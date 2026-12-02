const CACHE_NAME = 'pos-cache-v22';
const OFFLINE_URL = '/offline';
const SHOP_OFFLINE_URL = '/shop/offline';
const MAX_CACHE_ITEMS = 100; // LRU eviction when exceeded

// Assets to cache immediately on install. Do not precache authenticated app
// pages; stale protected HTML can survive deploys in iOS PWAs and surface old
// server-render errors even after production has been fixed.
const PRECACHE_ASSETS = [
  '/offline',
  '/offline/sales',
  '/launch',
  '/shop/offline',
  '/manifest.json',
  '/favicon.png',
  '/apple-touch-icon.png',
  '/brand/tillflow-logo-blue.png',
  '/brand/tillflow-symbol-blue.png',
  '/icons/tillflow-icon-192.png',
  '/icons/tillflow-icon-512.png'
];

// API routes that should be cached for offline access
const CACHEABLE_API_ROUTES = [
  '/api/offline/cache-data'
];

// Public storefront API routes cached for offline browsing.
// These responses are unauthenticated.
const STOREFRONT_CATALOG_ROUTES = [
  '/api/storefront/catalog'
];

/** Trim cache to MAX_CACHE_ITEMS using LRU eviction (oldest first). */
async function trimCache(cacheName, maxItems) {
  const cache = await caches.open(cacheName);
  // Immutable build chunks and the offline shell are not disposable runtime
  // catalogue entries. Evicting them can break checkout after connection loss.
  const keys = (await cache.keys()).filter((key) => {
    const pathname = new URL(key.url).pathname;
    return !pathname.startsWith('/_next/static/') && !PRECACHE_ASSETS.includes(pathname);
  });
  if (keys.length > maxItems) {
    // Delete oldest entries first
    const toDelete = keys.slice(0, keys.length - maxItems);
    await Promise.all(toDelete.map((key) => cache.delete(key)));
  }
}

// Install event - cache core assets. Activate immediately so stale protected
// HTML from older service workers is cleared as soon as this version lands.
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_ASSETS);
    })
  );
});

// Activate event - clean up old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name.startsWith('pos-cache-') && name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    })
  );
  self.clients.claim();
});

// Fetch event - network first, fallback to cache
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== 'GET') return;

  // Skip cross-origin requests entirely. <img> requests are mode:'no-cors'
  // by default, so if we re-fetch and respond with the result the browser
  // gets an opaque response and refuses to render it. Common cross-origin
  // sources here are Vercel Blob (merchant logos, product images), Sentry,
  // and Google Fonts. Letting them go straight to the network is correct.
  if (url.origin !== self.location.origin) return;

  // Skip Next.js internal routes (but not all of _next, we want static assets)
  if (url.pathname.startsWith('/_next/webpack') ||
    url.pathname.startsWith('/_next/static/development')) {
    return;
  }

  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && (response.type === 'basic' || response.type === 'cors')) {
        try { await cache.put(request, response.clone()); } catch { /* Quota must not break online loads. */ }
      }
      return response;
    })());
    return;
  }

  // Handle API routes specially
  if (url.pathname.startsWith('/api')) {
    // Only cache specific offline API routes
    const isCacheableApi = CACHEABLE_API_ROUTES.some(
      (route) => url.pathname.startsWith(route)
    );

    if (isCacheableApi) {
      event.respondWith(
        fetch(request)
          .then((response) => {
            if (response.ok) {
              const responseClone = response.clone();
              caches.open(CACHE_NAME).then((cache) => {
                cache.put(request, responseClone);
                trimCache(CACHE_NAME, MAX_CACHE_ITEMS);
              });
            }
            return response;
          })
          .catch(async () => {
            const cachedResponse = await caches.match(request);
            if (cachedResponse) {
              return cachedResponse;
            }
            return new Response(JSON.stringify({ error: 'Offline' }), {
              status: 503,
              statusText: 'Service Unavailable',
              headers: { 'Content-Type': 'application/json' }
            });
          })
      );
      return;
    }

    // Live availability takes priority; the cached catalogue is an offline fallback.
    const isStorefrontCatalog = STOREFRONT_CATALOG_ROUTES.some(
      (route) => url.pathname.startsWith(route)
    );
    if (isStorefrontCatalog) {
      event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME);
        const network = fetch(request, { cache: 'no-store' })
          .then((response) => {
            if (response.ok) {
              cache.put(request, response.clone());
              trimCache(CACHE_NAME, MAX_CACHE_ITEMS);
            }
            return response;
          })
          .catch(() => null);
        const fresh = await network;
        if (fresh) return fresh;
        const cached = await cache.match(request);
        if (cached) return cached;
        return new Response(JSON.stringify({ error: 'Offline' }), {
          status: 503,
          statusText: 'Service Unavailable',
          headers: { 'Content-Type': 'application/json' }
        });
      })());
      return;
    }

    // Non-cacheable API routes - network only
    return;
  }

  // Handle page navigation and static assets
  event.respondWith(
    fetch(request)
      .then((response) => {
        // Cache successful static responses. Authenticated HTML/RSC pages must
        // stay network-fresh so dashboard, billing, and POS pages do not hold
        // stale tenant-specific server output after a deploy.
        if (response.ok && (response.type === 'basic' || response.type === 'cors')) {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            if (url.pathname.startsWith('/_next/static')) {
              cache.put(request, responseClone);
            }
            if (url.pathname === OFFLINE_URL || url.pathname === '/offline/sales' || url.pathname === SHOP_OFFLINE_URL) {
              cache.put(request, responseClone);
            }
            trimCache(CACHE_NAME, MAX_CACHE_ITEMS);
          });
        }
        return response;
      })
      .catch(async () => {
        // Network failed, try cache
        const cachedResponse = await caches.match(request);
        if (cachedResponse) {
          return cachedResponse;
        }

        // For navigation requests, show offline page
        if (request.mode === 'navigate') {
          // Storefront pages get a customer-facing offline page so
          // shoppers don't see the admin/POS offline shell.
          const isStorefront = url.pathname.startsWith('/shop');
          const offlineKey = isStorefront ? SHOP_OFFLINE_URL : OFFLINE_URL;
          const offlineResponse = await caches.match(offlineKey);
          if (offlineResponse) {
            return offlineResponse;
          }
        }

        // Return generic offline response
        return new Response('Offline', {
          status: 503,
          statusText: 'Service Unavailable'
        });
      })
  );
});

// Handle messages from the app
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') {
    self.skipWaiting();
  }

  // Force update cache data
  if (event.data === 'refreshCache') {
    caches.open(CACHE_NAME).then((cache) => {
      CACHEABLE_API_ROUTES.forEach((route) => {
        fetch(route).then((response) => {
          if (response.ok) {
            cache.put(route, response);
          }
        });
      });
    });
  }
});

// ---- Background sync helpers (raw IndexedDB, no idb lib in SW) ----

// Dead-letter store for permanent (4xx) sync failures
function openFailedSalesDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('pos-dead-letter', 1);
    request.onupgradeneeded = (e) => {
      e.target.result.createObjectStore('failed-sales', { autoIncrement: true });
    };
    request.onsuccess = (e) => resolve(e.target.result);
    request.onerror = (e) => reject(e.target.error);
  });
}

async function moveToDead(payload, statusCode, errorMessage) {
  const db = await openFailedSalesDB();
  const tx = db.transaction('failed-sales', 'readwrite');
  const store = tx.objectStore('failed-sales');
  store.add({ payload, statusCode, errorMessage, failedAt: new Date().toISOString() });
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  const clients = await self.clients.matchAll({ type: 'window' });
  for (const client of clients) {
    client.postMessage({ type: 'OFFLINE_SALE_FAILED', statusCode, errorMessage });
  }
}

function openOfflineDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('pos-offline-db', 4);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => { req.result.onversionchange = () => req.result.close(); resolve(req.result); };
    // If DB hasn't been created by client yet, create stores so we don't crash
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('salesQueue')) db.createObjectStore('salesQueue', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('products')) {
        db.createObjectStore('products', { keyPath: ['businessId', 'storeId', 'id'] });
      } else if (e.oldVersion < 4) {
        const rows = req.transaction.objectStore('products').getAll();
        rows.onsuccess = () => {
          db.deleteObjectStore('products');
          const products = db.createObjectStore('products', { keyPath: ['businessId', 'storeId', 'id'] });
          for (const row of rows.result) {
            if (row.businessId && row.storeId && row.id) products.put(row);
          }
        };
      }
      if (!db.objectStoreNames.contains('business')) db.createObjectStore('business', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('store')) db.createObjectStore('store', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('customers')) db.createObjectStore('customers', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('tills')) db.createObjectStore('tills', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('syncMeta')) db.createObjectStore('syncMeta', { keyPath: 'key' });
    };
  });
}

function getActiveBusinessIdFromDB(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('syncMeta', 'readonly');
    const store = tx.objectStore('syncMeta');
    const req = store.get('active-business');
    req.onsuccess = () => resolve(req.result?.value ?? null);
    req.onerror = () => reject(req.error);
  });
}

function getPendingSalesFromDB(db) {
  // Read scope before starting the queue request: awaiting between getAll() and
  // attaching onsuccess can lose IndexedDB's completion event. Missing metadata
  // must never turn a scoped background sync into a scan across every business.
  return getActiveBusinessIdFromDB(db).catch(() => null).then((activeBusinessId) => {
    if (!activeBusinessId) return [];
    return new Promise((resolve, reject) => {
      const tx = db.transaction('salesQueue', 'readonly');
      const store = tx.objectStore('salesQueue');
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result || []).filter((s) => {
        if (s.synced || s.businessId !== activeBusinessId) return false;
        return (s.status || 'pending') === 'pending';
      }));
      req.onerror = () => reject(req.error);
    });
  });
}

function markSaleSyncedInDB(db, id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('salesQueue', 'readwrite');
    const store = tx.objectStore('salesQueue');
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const sale = getReq.result;
      if (sale) {
        sale.synced = true;
        store.put(sale);
      }
      tx.oncomplete = () => resolve();
    };
    getReq.onerror = () => reject(getReq.error);
  });
}

async function syncSalesDirectly() {
  const db = await openOfflineDB();
  const pending = await getPendingSalesFromDB(db);
  let transientFailure = false;
  for (const sale of pending) {
    try {
      const res = await fetch('/api/offline/sync-sale', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sale),
      });
      // A logged-out/expired session must not reclassify retained sales as rejected.
      // Keep the durable queue until authentication is restored, just as for transport failures.
      if (res.status === 401 || res.status === 403 || res.status === 408 || res.status === 429) {
        throw new Error(`Sync temporarily unavailable: HTTP ${res.status}`);
      }
      if (res.status >= 400 && res.status < 500) {
        const body = await res.json().catch(() => ({}));
        const syncStatus = body && body.status;
        // The browser may have switched accounts since the SW cached its scope.
        // Keep another business's sale untouched until its correct session returns.
        if (body.reason === 'tenant_mismatch') {
          throw new Error('Offline sale belongs to a different active business.');
        }
        // needs_review stays in the queue for Recovery centre — do not recreate.
        if (syncStatus === 'needs_review') {
          continue;
        }
        // Permanent reject — move to dead-letter, don't retry
        await moveToDead(sale, res.status, body.reason || body.error || `Server rejected: HTTP ${res.status}`);
        continue; // skip markSaleSyncedInDB, don't throw (so Background Sync won't retry)
      }
      if (!res.ok) {
        throw new Error(`Sync failed: HTTP ${res.status}`); // transient — retry-able
      }
      if (res.ok) await markSaleSyncedInDB(db, sale.id);
    } catch (_) {
      // Keep this sale pending and reject the event after processing other rows.
      transientFailure = true;
    }
  }
  db.close();
  if (transientFailure) throw new Error('Offline sales remain pending after a transient sync failure.');
}

// Background sync for offline sales (if browser supports it)
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-offline-sales') {
    event.waitUntil(syncSalesDirectly());
  }
});
