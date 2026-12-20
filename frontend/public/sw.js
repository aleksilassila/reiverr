// Keeps the app shell (index.html, manifest, images of public/) for when the server is unreachable.
// Network first, so a new build is served as soon as the server answers; the API and media streams are never touched.
// Bump the version when what is cached changes shape: activate deletes every other cache.
// shortcut: hashed files of earlier builds stay in the cache until then, prune them if the cache grows noticeably
const CACHE = 'reiverr-shell-v1';

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll(['./', './manifest.json']))
			.then(() => self.skipWaiting())
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
			)
			.then(() => self.clients.claim())
	);
});

function isShellRequest(request) {
	const scope = self.registration.scope;
	return (
		request.method === 'GET' &&
		!request.headers.has('range') &&
		request.url.indexOf(scope) === 0 &&
		request.url.indexOf(scope + 'api/') !== 0
	);
}

self.addEventListener('fetch', (event) => {
	const request = event.request;
	if (!isShellRequest(request)) return;
	// Every route is the same index.html, kept once
	const key = request.mode === 'navigate' ? './' : request;

	event.respondWith(
		fetch(request)
			.then((response) => {
				if (response.ok && response.type === 'basic') {
					const copy = response.clone();
					caches.open(CACHE).then((cache) => cache.put(key, copy));
				}
				return response;
			})
			.catch(() => caches.match(key).then((cached) => cached || Response.error()))
	);
});
