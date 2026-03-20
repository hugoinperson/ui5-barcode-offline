# UI5 PWA / Service Worker Implementation Guide

> Comprehensive guidelines for building offline-capable SAPUI5 applications with service workers.
> Based on real-world POC experience — every pitfall documented here was hit in practice.

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [Build Strategy](#build-strategy)
3. [Service Worker Design](#service-worker-design)
4. [Caching Strategy](#caching-strategy)
5. [Offline Support](#offline-support)
6. [Update & Deployment](#update--deployment)
7. [HTTPS & Certificate Requirements](#https--certificate-requirements)
8. [Debugging](#debugging)
9. [Common Pitfalls](#common-pitfalls)
10. [Production Checklist](#production-checklist)

---

## Architecture Overview

### Why PWA for UI5?

Warehouse/field workers need apps that work in WiFi dead zones. A PWA with service worker allows:
- Full offline functionality after first load
- Background sync when connectivity returns
- Home screen installation (native app feel)
- No app store deployment needed

### Key Components

```
┌─────────────────────────────────────┐
│  Browser                            │
│  ┌──────────┐   ┌────────────────┐  │
│  │  UI5 App │◄──│ Service Worker │  │
│  └────┬─────┘   └───────┬────────┘  │
│       │                 │           │
│       │          ┌──────┴──────┐    │
│       │          │ Cache API   │    │
│       │          └─────────────┘    │
└───────┼─────────────────────────────┘
        │
   ┌────┴────┐
   │ Server  │
   └─────────┘
```

---

## Build Strategy

### Use Self-Contained Build

```bash
npx @ui5/cli build self-contained --dest dist
```

This generates `sap-ui-custom.js` — a single JS bundle containing UI5 core + all used libraries. This is **critical** for offline support because:
- CDN-hosted UI5 means hundreds of dynamic module requests that are nearly impossible to cache reliably
- Same-origin resources can be cached without CORS/opaque response issues
- Predictable file set for precaching

### The `--all` Flag: Use With Caution

```bash
# Includes ALL framework resources (CSS, fonts, i18n, WASM, etc.)
npx @ui5/cli build self-contained --all --dest dist
```

- Produces a complete, self-contained deployment (~300-400MB for typical apps)
- **High memory usage** — can OOM on constrained build servers (<4GB RAM)
- If OOM is an issue, use the hybrid approach below

### Hybrid Build Approach (Low-Memory Environments)

If `--all` OOMs, build in two steps:

```bash
# Step 1: Self-contained bundle (JS only, ~40s, low memory)
npx @ui5/cli build self-contained --dest dist

# Step 2: Dependency build (gets CSS, fonts, i18n)
npx @ui5/cli build --dest /tmp/ui5-deps \
  --include-dependency themelib_sap_horizon \
  --include-dependency sap.ui.core \
  --include-dependency sap.m \
  --include-dependency sap.ui.layout \
  --include-dependency sap.ndc  # add your libraries

# Step 3: Copy needed resources into dist
cp -r /tmp/ui5-deps/resources/sap dist/resources/
```

### Critical Resources to Include

Beyond `sap-ui-custom.js`, UI5 loads these at runtime — they MUST be in your dist:

| Resource | Path | Why |
|----------|------|-----|
| Theme CSS | `resources/sap/*/themes/sap_horizon/library.css` | Visual rendering |
| Theme parameters | `resources/sap/*/themes/sap_horizon/library-parameters.json` | Theme engine |
| Base theme CSS | `resources/sap/ui/core/themes/base/library.css` | Base styles |
| Icon font | `resources/sap/ui/core/themes/sap_horizon/fonts/SAP-icons.woff2` | SAP icons |
| CLDR data | `resources/sap/ui/core/cldr/en.json` | Date/number formatting |
| Message bundles | `resources/sap/*/messagebundle_en.properties` | UI text/labels |
| Core date | `resources/sap/ui/core/date/Gregorian.js` | Date handling |
| ComponentSupport | `resources/sap/ui/core/ComponentSupport.js` | Component bootstrap |

### Special: sap.ndc (Barcode Scanner)

If using `sap.ndc.BarcodeScanner`:
- `zxing_reader.js` — the barcode scanner JS
- **`zxing_reader.wasm`** — the WASM binary (often missed! Scanner silently fails without it)
- `sapNdcBarcodeScanner.css` — scanner dialog styles

The WASM file is NOT included by the self-contained JS bundle because it's a binary. You must copy it explicitly.

### Build Warnings You Can Ignore

```
error: Module xxx/service-worker.js requires top level scope...
error: Module sap/ndc/thirdparty/zxingcpp/zxing_reader.js requires top level scope...
```

These are informational — the bundler can't inline these files but they're still copied to dist as standalone files.

---

## Service Worker Design

### Registration (index.html)

```html
<script>
if ('serviceWorker' in navigator) {
  // Auto-reload when new SW takes control
  var refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', function() {
    if (!refreshing) {
      refreshing = true;
      window.location.reload();
    }
  });

  window.addEventListener('load', function() {
    navigator.serviceWorker.register('./service-worker.js')
      .then(function(reg) {
        console.log('SW registered, scope:', reg.scope);
      })
      .catch(function(err) {
        console.error('SW registration failed:', err);
      });
  });
}
</script>
```

**Key points:**
- Register on `window.load` (don't block initial page render)
- `controllerchange` listener auto-reloads when updates activate — users get new version seamlessly
- Use `refreshing` flag to prevent reload loops

### Service Worker Structure

```javascript
const CACHE_VERSION = 'v1';  // BUMP THIS ON EVERY DEPLOYMENT
const CACHE_NAME = 'myapp-' + CACHE_VERSION;

// === INSTALL: Precache critical resources ===
self.addEventListener('install', function(event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      return Promise.allSettled(
        PRECACHE_URLS.map(function(url) {
          return cache.add(url).catch(function(err) {
            console.warn('Failed to precache:', url, err);
          });
        })
      );
    }).then(function() {
      return self.skipWaiting();  // Activate immediately
    })
  );
});

// === ACTIVATE: Clean old caches ===
self.addEventListener('activate', function(event) {
  event.waitUntil(
    caches.keys().then(function(names) {
      return Promise.all(
        names.filter(function(n) {
          return n.startsWith('myapp-') && n !== CACHE_NAME;
        }).map(function(n) {
          return caches.delete(n);
        })
      );
    }).then(function() {
      return self.clients.claim();  // Control all open tabs
    })
  );
});

// === FETCH: Network-first with cache fallback ===
self.addEventListener('fetch', function(event) {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    fetch(event.request).then(function(response) {
      if (response.ok || response.type === 'opaque') {
        var clone = response.clone();
        caches.open(CACHE_NAME).then(function(cache) {
          cache.put(event.request, clone);
        });
      }
      return response;
    }).catch(function() {
      return caches.match(event.request, { ignoreSearch: true }).then(function(cached) {
        if (cached) return cached;
        if (event.request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return new Response('', { status: 503, statusText: 'Offline' });
      });
    })
  );
});
```

---

## Caching Strategy

### ⚠️ CRITICAL: Use `Promise.allSettled`, NOT `cache.addAll`

```javascript
// ❌ BAD — if ANY file fails, NOTHING gets cached (atomic failure)
cache.addAll(urls);

// ✅ GOOD — each file cached independently, partial success is OK
Promise.allSettled(
  urls.map(function(url) {
    return cache.add(url).catch(function(err) {
      console.warn('Failed to cache:', url, err);
    });
  })
);
```

This was our #1 lesson. `cache.addAll()` is atomic — one 404 or timeout and your entire precache fails silently. Users go offline with an empty cache.

### Network-First Strategy (Recommended for UI5)

```
Online:  Request → Network → Cache response → Return to app
Offline: Request → Network fails → Serve from cache
```

**Why network-first over cache-first:**
- Online users always get fresh content (no stale cache issues)
- Cache only used as offline fallback
- Eliminates the "white screen from stale cache" problem
- Cache-first caused deadlocks in our POC when cached opaque responses were broken

### `ignoreSearch: true` for Cache Matching

```javascript
caches.match(event.request, { ignoreSearch: true })
```

UI5 appends query strings for cache-busting (e.g., `style.css?v=5`). Without `ignoreSearch: true`, the cached `style.css` won't match the request for `style.css?v=5`.

### What to Precache

Precache the **minimum set** needed for offline functionality:

```javascript
const PRECACHE_URLS = [
  // App shell
  './',
  './index.html',
  './Component.js',
  './manifest.json',
  './manifest.webmanifest',

  // Views & controllers
  './controller/Main.controller.js',
  './view/Main.view.xml',

  // Styles & icons
  './css/style.css',
  './icon.svg',
  './icon-180.png',

  // UI5 self-contained bundle (~2.5MB)
  './resources/sap-ui-custom.js',

  // Theme CSS (one per library used)
  './resources/sap/ui/core/themes/sap_horizon/library.css',
  './resources/sap/ui/core/themes/base/library.css',
  './resources/sap/m/themes/sap_horizon/library.css',
  // ... add for each library

  // Theme parameters
  './resources/sap/ui/core/themes/sap_horizon/library-parameters.json',
  './resources/sap/m/themes/sap_horizon/library-parameters.json',
  // ... add for each library

  // Icon font
  './resources/sap/ui/core/themes/sap_horizon/fonts/SAP-icons.woff2',

  // i18n & CLDR
  './resources/sap/ui/core/cldr/en.json',
  './resources/sap/ui/core/messagebundle_en.properties',
  './resources/sap/m/messagebundle_en.properties',
  // ... add for each library

  // Runtime dependencies
  './resources/sap/ui/core/date/Gregorian.js',
  './resources/sap/ui/core/ComponentSupport.js',

  // WASM binaries (if using barcode scanner)
  './resources/sap/ndc/thirdparty/zxingcpp/zxing_reader.js',
  './resources/sap/ndc/thirdparty/zxingcpp/zxing_reader.wasm',
];
```

**Everything else** gets runtime-cached via the fetch handler on first use.

### Third-Party CDN Libraries

If you load any libraries from CDN (e.g., JsBarcode, qrcode-generator):

```javascript
const CDN_LIBS = [
  'https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js',
];

// Precache as best-effort (don't fail install if CDN is down)
Promise.allSettled(
  CDN_LIBS.map(function(url) {
    return cache.add(url).catch(function() {});
  })
);
```

**For production:** bundle these locally instead of relying on CDN. Offline-first means no external dependencies.

---

## Offline Support

### IndexedDB for Application Data

Service worker caches handle static resources. For **application data** (scan logs, form data, etc.), use IndexedDB:

```javascript
// IndexedDB for structured data persistence
var request = indexedDB.open('MyAppDB', 1);
request.onupgradeneeded = function(e) {
  var db = e.target.result;
  db.createObjectStore('scans', { keyPath: 'id', autoIncrement: true });
};
```

- IndexedDB persists across sessions and offline restarts
- Use localStorage as fallback only (5MB limit, synchronous, no structured data)
- Always check storage availability and degrade gracefully

### Online/Offline Detection

```javascript
// Model property
oModel.setProperty('/isOnline', navigator.onLine);

window.addEventListener('online', function() {
  oModel.setProperty('/isOnline', true);
});
window.addEventListener('offline', function() {
  oModel.setProperty('/isOnline', false);
});
```

### Background Sync (Future Enhancement)

When the app collects data offline, queue it for sync when connectivity returns:

```javascript
// Register for background sync
navigator.serviceWorker.ready.then(function(reg) {
  return reg.sync.register('sync-scans');
});

// In service worker
self.addEventListener('sync', function(event) {
  if (event.tag === 'sync-scans') {
    event.waitUntil(syncPendingScans());
  }
});
```

---

## Update & Deployment

### How Automatic Updates Work

1. Browser fetches `service-worker.js` on every page load
2. If the file differs by even one byte → triggers `install` event
3. New SW installs, `skipWaiting()` activates it immediately
4. `clients.claim()` takes control of all open tabs
5. `controllerchange` event fires → page reloads with new version
6. Old caches cleaned up in `activate` handler

**Users never need to manually clear cache or website data.** This is all automatic.

### Deployment Checklist

For every deployment:

1. ✅ Bump `CACHE_VERSION` in `service-worker.js`
2. ✅ Update precache URL list if new files were added
3. ✅ Build with `ui5 build self-contained`
4. ✅ Copy framework resources (CSS, fonts, i18n, WASM)
5. ✅ Replace `service-worker.js` in dist (don't let the build overwrite it)
6. ✅ Test: load online → go offline → reload → app works

### Version Bumping

```javascript
// Always bump on deployment — this is what triggers the update
const CACHE_VERSION = 'v2';  // was 'v1'
```

The cache version change causes:
- New SW byte-diff detected → install triggered
- New cache name → old cache cleaned up in activate
- All resources re-cached under new version

### Never Cache the Service Worker Itself

Browsers handle SW caching via HTTP cache headers. Set appropriate headers on your server:

```
Cache-Control: no-cache, no-store
```

for `service-worker.js` specifically. This ensures the browser always checks for updates.

---

## HTTPS & Certificate Requirements

### HTTPS is Mandatory

Service workers **only work over HTTPS** (exception: `localhost` for development).

### Safari/iOS Specific Requirements

- **Self-signed certificates do NOT work for service workers on iOS Safari**
- SW registration silently fails or hangs with self-signed certs
- You need a real trusted certificate (Let's Encrypt, corporate CA, etc.)

### Development with Tailscale

For testing on mobile devices during development:

```bash
# Get a real Let's Encrypt cert via Tailscale
sudo tailscale cert \
  --cert-file ./cert.pem \
  --key-file ./key.pem \
  your-hostname.tailnet-name.ts.net
```

- Tailscale FQDN only resolves within your tailnet (no public exposure)
- Certificate is trusted by all browsers
- Access app at `https://your-hostname.tailnet-name.ts.net:8443`

### Production Server Requirements

- Use a threaded HTTP server (Python's `http.server` is single-threaded and will crash under concurrent HTTPS requests)
- For Python dev servers, use `ThreadingMixIn`:

```python
import socketserver, http.server

class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True
```

- For production: use nginx, Apache, or SAP BTP static file hosting

---

## Debugging

### Debug Overlay (Development Only)

Add a togglable debug panel to see SW status and cache contents:

```html
<div id="sw-debug" style="display:none; position:fixed; bottom:0; ...">
  <span>Cache: <strong id="cache-version">—</strong></span>
  <span id="sw-status">Loading...</span>
  <button onclick="checkCaches()">🔄</button>
</div>
```

**Hide for demos and production.** Use `display:none` and a keyboard shortcut or URL parameter to toggle.

### Console Logging in Service Worker

```javascript
// In service-worker.js — visible in browser DevTools > Application > Service Workers
console.log('[SW] Installing version:', CACHE_VERSION);
console.warn('[SW] Failed to cache:', url);
```

### Safari DevTools for iOS

1. Connect iPhone to Mac via USB
2. Safari → Develop → [Device Name] → [Page]
3. Application tab → Service Workers → see install/activate status
4. Console → see SW logs

### Common Debug Scenarios

| Symptom | Likely Cause | Fix |
|---------|-------------|-----|
| White screen offline | Precache failed (addAll atomic failure) | Switch to Promise.allSettled |
| White screen online | Old broken SW serving stale cache | Bump version, ensure network-first |
| SW "redundant" | Expected after self-unregistering SW | Normal lifecycle state |
| Scanner "not available" | Missing `.wasm` file | Copy WASM to dist explicitly |
| Styles missing offline | Theme CSS not in precache list | Add library.css paths to precache |
| Icons missing offline | Font file not cached | Add SAP-icons.woff2 to precache |

---

## Common Pitfalls

### 1. CDN-Hosted UI5 + Service Worker = Pain

**Problem:** UI5 from CDN loads hundreds of modules dynamically. Cross-origin responses are "opaque" — you can't inspect them, and they consume ~7MB each in cache storage.

**Solution:** Always use self-contained build for PWA. Same-origin resources only.

### 2. `cache.addAll()` Atomic Failure

**Problem:** One failed URL = entire precache fails. No partial caching.

**Solution:** Use `Promise.allSettled()` with individual `cache.add()` calls.

### 3. Cache-First Strategy Deadlocks

**Problem:** If a broken response gets cached, cache-first serves the broken response forever. Online users get white screens.

**Solution:** Always use network-first. Cache is only a fallback.

### 4. Query String Cache Misses

**Problem:** Cached `style.css` doesn't match request for `style.css?v=5`.

**Solution:** Use `{ ignoreSearch: true }` in `caches.match()`.

### 5. Python Single-Threaded HTTPS Server

**Problem:** `http.server.HTTPServer` is single-threaded. Concurrent HTTPS requests cause `ConnectionResetError` and dropped responses. App appears broken.

**Solution:** Use `ThreadingMixIn` for development, proper web server for production.

### 6. Missing WASM Files

**Problem:** UI5 build self-contained bundles JS but not WASM binaries. `sap.ndc.BarcodeScanner` silently falls back to manual entry mode.

**Solution:** Explicitly copy `.wasm` files to dist after build.

### 7. Self-Signed Certs on iOS Safari

**Problem:** Service worker registration silently fails with self-signed HTTPS certs.

**Solution:** Use real certs (Let's Encrypt via Tailscale for dev, proper CA for production).

### 8. Stale SW After Broken Deploy

**Problem:** A buggy SW gets deployed, caches broken responses, and blocks all updates.

**Solution:** 
- Always have a "nuclear reset" page (`reset.html`) that unregisters SW and clears all caches
- Ensure SW fetch handler is network-first (so fixes can reach the browser)
- Include `skipWaiting()` + `clients.claim()` in every SW version

### 9. UI5 Build `--all` OOM

**Problem:** Full dependency build (`--all`) exceeds available memory on small servers.

**Solution:** Hybrid build approach — self-contained for JS, separate dependency build for CSS/fonts, merge manually.

---

## Production Checklist

### Before Go-Live

- [ ] Self-contained build produces complete dist
- [ ] All framework resources present (CSS, fonts, i18n, WASM)
- [ ] Service worker uses `Promise.allSettled` (not `addAll`)
- [ ] Service worker uses network-first strategy
- [ ] Service worker uses `ignoreSearch: true` in cache matching
- [ ] `skipWaiting()` + `clients.claim()` in SW
- [ ] `controllerchange` → reload in registration code
- [ ] HTTPS with trusted certificate
- [ ] Threaded/production web server (not Python http.server)
- [ ] `reset.html` nuclear reset page deployed (hidden, for support use)
- [ ] Cache version bumping documented in deployment runbook
- [ ] Debug overlay hidden (`display:none`)
- [ ] Tested: online load → offline reload → full functionality
- [ ] Tested: deploy update → automatic update without user action
- [ ] Tested: app works after "kill app → go offline → reopen"
- [ ] IndexedDB persistence verified across offline restarts
- [ ] No CDN dependencies in offline-critical path
- [ ] PWA manifest (`manifest.webmanifest`) configured with correct name, icons, display mode

### Deployment Runbook

```bash
# 1. Build
npx @ui5/cli build self-contained --all --dest dist
# (or hybrid approach if OOM)

# 2. Copy service worker (maintained separately from build)
cp service-worker.js dist/

# 3. Bump version in dist/service-worker.js
# CACHE_VERSION = 'vN+1'

# 4. Verify critical files
ls dist/resources/sap-ui-custom.js          # JS bundle
ls dist/resources/sap/*/themes/*/library.css # Theme CSS
ls dist/resources/sap/ui/core/themes/*/fonts/*.woff2  # Fonts

# 5. Deploy dist/ to web server

# 6. Verify: load app, check console for "SW installed vN+1"
```

---

## References

- [SAP OpenUI5 PWA Sample](https://github.com/nickreiners/openui5-pwa-sample) — official SAP sample showing SW + UI5
- [MDN Service Worker API](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)
- [web.dev: Service Worker Lifecycle](https://web.dev/articles/service-worker-lifecycle)
- [UI5 CLI Build Documentation](https://sap.github.io/ui5-tooling/stable/pages/Builder/)
- SAP Note 2991445 — approved third-party libraries for use with SAPUI5
