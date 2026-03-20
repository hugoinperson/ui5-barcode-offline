// Service Worker v8 — resilient precache + network-first
const CACHE_VERSION = 'v16';
const CACHE_NAME = 'bcscan-' + CACHE_VERSION;

// Critical files to precache (each cached individually — no atomic failure)
const PRECACHE = [
  './',
  './index.html',
  './Component.js',
  './manifest.json',
  './manifest.webmanifest',
  './controller/Main.controller.js',
  './view/Main.view.xml',
  './css/style.css',
  './icon.svg',
  './icon-180.png',
  './resources/sap-ui-custom.js',
  './resources/sap/ui/core/themes/sap_horizon/library.css',
  './resources/sap/ui/core/themes/base/library.css',
  './resources/sap/m/themes/sap_horizon/library.css',
  './resources/sap/ui/layout/themes/sap_horizon/library.css',
  './resources/sap/ui/unified/themes/sap_horizon/library.css',
  './resources/sap/ui/core/themes/sap_horizon/library-parameters.json',
  './resources/sap/m/themes/sap_horizon/library-parameters.json',
  './resources/sap/ui/layout/themes/sap_horizon/library-parameters.json',
  './resources/sap/ui/unified/themes/sap_horizon/library-parameters.json',
  './resources/sap/ui/core/themes/sap_horizon/fonts/SAP-icons.woff2',
  './resources/sap/ui/core/cldr/en.json',
  './resources/sap/ui/core/messagebundle_en.properties',
  './resources/sap/m/messagebundle_en.properties',
  './resources/sap/ui/layout/messagebundle_en.properties',
  './resources/sap/ui/unified/messagebundle_en.properties',
  './resources/sap/ndc/messagebundle_en.properties',
  './resources/sap/ui/core/date/Gregorian.js',
  './resources/sap/ui/core/ComponentSupport.js',
  './resources/sap/ndc/library.js',
  './resources/sap/ndc/BarcodeScanner.js',
  './resources/sap/ndc/BarcodeScannerButton.js',
  './resources/sap/ndc/BarcodeScannerButtonRenderer.js',
  './resources/sap/ndc/BarcodeScannerUIContainer.js',
  './resources/sap/ndc/css/sapNdcBarcodeScanner.css',
  './resources/sap/ndc/thirdparty/zxingcpp/zxing_reader.js',
  './resources/sap/ndc/thirdparty/zxingcpp/zxing_reader.wasm',
  'https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js',
  'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js'
];

self.addEventListener('install', function(event) {
  console.log('[SW] Installing v8...');
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      // Cache each file individually — partial success is OK
      return Promise.allSettled(
        PRECACHE.map(function(url) {
          return cache.add(url).then(function() {
            console.log('[SW] Cached: ' + url);
          }).catch(function(err) {
            console.warn('[SW] Failed to cache: ' + url, err.message || err);
          });
        })
      );
    }).then(function(results) {
      var ok = results.filter(function(r) { return r.status === 'fulfilled'; }).length;
      console.log('[SW] Precache done: ' + ok + '/' + PRECACHE.length + ' files');
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function(event) {
  console.log('[SW] Activating v8...');
  event.waitUntil(
    caches.keys().then(function(names) {
      return Promise.all(
        names.filter(function(n) { return n.startsWith('bcscan-') && n !== CACHE_NAME; })
            .map(function(n) { return caches.delete(n); })
      );
    }).then(function() {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function(event) {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    fetch(event.request).then(function(response) {
      // Network success — update cache
      if (response.ok || response.type === 'opaque') {
        var clone = response.clone();
        caches.open(CACHE_NAME).then(function(cache) {
          cache.put(event.request, clone);
        });
      }
      return response;
    }).catch(function() {
      // Network failed — try cache
      return caches.match(event.request, { ignoreSearch: true }).then(function(cached) {
        if (cached) return cached;
        // Navigation fallback
        if (event.request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return new Response('', { status: 503, statusText: 'Offline' });
      });
    })
  );
});
