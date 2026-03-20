// Service Worker for Barcode Scanner PWA
// Based on SAP-samples/openui5-pwa-sample pattern
const CACHE_VERSION = 'v6';
const CACHE_NAME = 'bcscan-' + CACHE_VERSION;

// UI5 CDN base
const UI5_BASE = 'https://ui5.sap.com/1.120.30/resources/';

// App shell files
const APP_FILES = [
	'./',
	'./index.html',
	'./Component.js',
	'./manifest.json',
	'./manifest.webmanifest',
	'./controller/Main.controller.js',
	'./view/Main.view.xml',
	'./css/style.css',
	'./icon.svg',
	'./icon-180.png'
];

// UI5 core library-preload bundles (each bundles hundreds of modules into one file)
const UI5_PRELOADS = [
	UI5_BASE + 'sap-ui-core.js',
	UI5_BASE + 'sap/ui/core/library-preload.js',
	UI5_BASE + 'sap/m/library-preload.js',
	UI5_BASE + 'sap/ui/layout/library-preload.js',
	UI5_BASE + 'sap/ndc/library-preload.js',
	UI5_BASE + 'sap/ui/core/themes/sap_horizon/library.css',
	UI5_BASE + 'sap/ui/core/themes/base/library.css',
	UI5_BASE + 'sap/m/themes/sap_horizon/library.css',
	UI5_BASE + 'sap/ui/layout/themes/sap_horizon/library.css',
	UI5_BASE + 'sap/ui/core/themes/base/fonts/SAP-icons.woff2',
	UI5_BASE + 'sap/ui/core/themes/sap_horizon/library-parameters.json',
	UI5_BASE + 'sap/ui/core/cldr/en.json'
];

// Third-party CDN libs
const CDN_LIBS = [
	'https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js',
	'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js'
];

// Install: precache everything
self.addEventListener('install', function (event) {
	event.waitUntil(
		caches.open(CACHE_NAME).then(function (cache) {
			// Cache app files first (same-origin, always works)
			return cache.addAll(APP_FILES).then(function () {
				// Then cache CDN libs
				return cache.addAll(CDN_LIBS);
			}).then(function () {
				// Then cache UI5 preloads one by one (don't fail install if one is missing)
				return Promise.allSettled(
					UI5_PRELOADS.map(function (url) {
						return cache.add(url).catch(function (err) {
							console.warn('Failed to precache: ' + url, err);
						});
					})
				);
			});
		}).then(function () {
			return self.skipWaiting();
		})
	);
});

// Activate: clean old caches, take control
self.addEventListener('activate', function (event) {
	event.waitUntil(
		caches.keys().then(function (names) {
			return Promise.all(
				names.filter(function (name) {
					return name.startsWith('bcscan-') && name !== CACHE_NAME;
				}).map(function (name) {
					return caches.delete(name);
				})
			);
		}).then(function () {
			return self.clients.claim();
		})
	);
});

// Fetch: network-first (try network, cache response, fall back to cache when offline)
self.addEventListener('fetch', function (event) {
	if (event.request.method !== 'GET') {
		return;
	}

	event.respondWith(
		fetch(event.request).then(function (response) {
			// Network succeeded — cache the fresh response
			if (response.ok || response.type === 'opaque') {
				var cacheName = (new URL(event.request.url).origin === self.location.origin) ? APP_CACHE : CDN_CACHE;
				var clone = response.clone();
				caches.open(cacheName).then(function (cache) {
					cache.put(event.request, clone);
				});
			}
			return response;
		}).catch(function () {
			// Network failed — serve from cache
			return caches.match(event.request).then(function (cached) {
				if (cached) {
					return cached;
				}
				// Nothing in cache either
				if (event.request.headers.get('accept') &&
					event.request.headers.get('accept').includes('text/html')) {
					return new Response(
						'<html><body style="font-family:sans-serif;text-align:center;padding:2rem;">'
						+ '<h2>📡 Offline</h2>'
						+ '<p>Some resources are not yet cached. Connect to network and reload.</p>'
						+ '</body></html>',
						{ headers: { 'Content-Type': 'text/html' } }
					);
				}
				return new Response('', { status: 503, statusText: 'Offline' });
			});
		})
	);
});
