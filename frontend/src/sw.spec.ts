import { describe, expect, it, vi } from 'vitest';
import source from '../public/sw.js?raw';

const scope = 'https://example.com/reiverr/';

type FetchEvent = { request: Request; respondWith: (response: Promise<Response>) => void };

function loadWorker(fetchImpl: (request: Request) => Promise<Response>) {
	const listeners: Record<string, (event: FetchEvent) => void> = {};
	const stored = new Map<string, Response>();
	const keyOf = (request: Request | string) =>
		typeof request === 'string' ? new URL(request, scope).href : request.url;
	const cache = {
		put: vi.fn(async (request: Request | string, response: Response) =>
			stored.set(keyOf(request), response)
		),
		addAll: vi.fn()
	};
	const caches = {
		open: async () => cache,
		match: async (request: Request | string) => stored.get(keyOf(request))
	};
	const self = {
		registration: { scope },
		addEventListener: (type: string, listener: (event: FetchEvent) => void) =>
			(listeners[type] = listener)
	};
	new Function('self', 'caches', 'fetch', 'Response', source)(self, caches, fetchImpl, Response);

	async function dispatchFetch(request: Request) {
		let responded: Promise<Response> | undefined;
		listeners.fetch!({ request, respondWith: (r: Promise<Response>) => (responded = r) });
		return responded && (await responded);
	}

	return { dispatchFetch, stored, cache };
}

function navigation(path: string) {
	const request = new Request(scope + path);
	Object.defineProperty(request, 'mode', { value: 'navigate' });
	return request;
}

// Responses made here have the type default, a fetch of the page's own origin gives basic
function sameOriginResponse(body: string, status = 200, contentType = 'text/html') {
	const response = new Response(body, { status, headers: { 'content-type': contentType } });
	Object.defineProperty(response, 'type', { value: 'basic' });
	response.clone = () => sameOriginResponse(body, status, contentType);
	return response;
}

describe('service worker', () => {
	it('leaves the API, media ranges, writes and other origins to the network', async () => {
		const { dispatchFetch } = loadWorker(async () => new Response('network'));

		expect(await dispatchFetch(new Request(scope + 'api/users/1'))).toBeUndefined();
		expect(
			await dispatchFetch(new Request(scope + 'video.mp4', { headers: { range: 'bytes=0-' } }))
		).toBeUndefined();
		expect(await dispatchFetch(new Request(scope + 'x', { method: 'POST' }))).toBeUndefined();
		expect(await dispatchFetch(new Request('https://example.com/other/'))).toBeUndefined();
		expect(await dispatchFetch(new Request('https://image.tmdb.org/a.jpg'))).toBeUndefined();
	});

	it('serves the cached shell when the server is unreachable', async () => {
		const { dispatchFetch, stored } = loadWorker(async () => {
			throw new TypeError('Failed to fetch');
		});
		stored.set(scope, new Response('shell'));

		expect(await (await dispatchFetch(navigation('movie/1')))?.text()).toBe('shell');
	});

	it('serves the cached shell when a proxy answers that the server is down', async () => {
		const { dispatchFetch, stored } = loadWorker(
			async () => new Response('Bad Gateway', { status: 502 })
		);
		stored.set(scope, new Response('shell'));

		expect(await (await dispatchFetch(navigation('')))?.text()).toBe('shell');
	});

	it('serves the cached shell when the server does not answer in time', async () => {
		vi.useFakeTimers();
		const { dispatchFetch, stored } = loadWorker(() => new Promise<Response>(() => {}));
		stored.set(scope, new Response('shell'));

		const response = dispatchFetch(navigation(''));
		await vi.advanceTimersByTimeAsync(5000);
		vi.useRealTimers();

		expect(await (await response)?.text()).toBe('shell');
	});

	it('keeps only the app as the shell', async () => {
		let body = '<html><div id="app"></div></html>';
		const { dispatchFetch, stored } = loadWorker(async () => sameOriginResponse(body));

		await dispatchFetch(navigation(''));
		await vi.waitFor(() => expect(stored.has(scope)).toBe(true));

		stored.clear();
		body = '<html><form>Sign in</form></html>';
		await dispatchFetch(navigation(''));
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(stored.has(scope)).toBe(false);
	});
});
