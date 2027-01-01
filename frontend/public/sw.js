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

// Only the app's own index.html, not a login page of a proxy in front of it
function storeShell(response) {
	const contentType = response.headers.get('content-type') || '';
	if (!response.ok || response.type !== 'basic' || contentType.indexOf('text/html') !== 0) return;
	response.text().then((html) => {
		if (html.indexOf('id="app"') === -1) return;
		caches
			.open(CACHE)
			.then((cache) => cache.put('./', new Response(html, { headers: response.headers })));
	});
}

// A server behind a proxy that is down answers 5xx, and one that is unreachable may never answer
function navigate(request) {
	return caches.match('./').then((cached) => {
		const network = fetch(request).then((response) => {
			if (response.status >= 500 && cached) return cached;
			storeShell(response.clone());
			return response;
		});
		if (!cached) return network;
		const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), 5000));
		return Promise.race([network.catch(() => cached), timeout]);
	});
}

self.addEventListener('fetch', (event) => {
	const request = event.request;
	if (!isShellRequest(request)) return;
	if (request.mode === 'navigate') {
		event.respondWith(navigate(request));
		return;
	}

	event.respondWith(
		fetch(request)
			.then((response) => {
				if (response.ok && response.type === 'basic') {
					const copy = response.clone();
					caches.open(CACHE).then((cache) => cache.put(request, copy));
				}
				return response;
			})
			.catch(() => caches.match(request).then((cached) => cached || Response.error()))
	);
});
