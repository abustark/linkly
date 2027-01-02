/* Linkly service worker — app-shell caching with non-disruptive updates.
   Bump VERSION and CACHE together to trigger the in-app update toast. */
const VERSION = '2.2.10';
const CACHE = 'linkly-v28';
const PRECACHE = [
    '/',
    '/dashboard.html',
    '/404.html',
    '/bio.html',
    '/shared.css',
    '/shared.js',
    '/home.css',
    '/dashboard.css',
    '/dashboard-extras.js',
    '/legal.css',
    '/api.css',
    '/mobile.css',
    '/favicon.svg',
    '/manifest.json',
    '/version.json',
    '/privacy.html',
    '/terms.html',
    '/api.html',
    '/demo-data.js',
    '/openapi.json'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE).then((cache) => cache.addAll(PRECACHE))
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    } else if (data.type === 'GET_VERSION' && event.ports && event.ports[0]) {
        event.ports[0].postMessage({ version: VERSION });
    }
});

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (url.pathname.indexOf('/api/') === 0) return;
    if (url.pathname === '/version.json') return; // always fetch latest version string from network

    if (request.mode === 'navigate') {
        event.respondWith(
            fetch(request)
                .then((response) => {
                    if (response && response.ok && !response.redirected) {
                        const copy = response.clone();
                        caches.open(CACHE).then((cache) => cache.put(request, copy));
                    }
                    return response;
                })
                .catch(() => caches.match(request).then((hit) => hit || caches.match('/')))
        );
        return;
    }

    event.respondWith(
        caches.match(request).then((hit) => {
            if (hit) {
                fetch(request).then((response) => {
                    if (response && response.ok && !response.redirected) {
                        const copy = response.clone();
                        caches.open(CACHE).then((cache) => cache.put(request, copy));
                    }
                }).catch(() => {});
                return hit;
            }
            return fetch(request).then((response) => {
                if (response && response.ok && !response.redirected) {
                    const copy = response.clone();
                    caches.open(CACHE).then((cache) => cache.put(request, copy));
                }
                return response;
            });
        })
    );
});
