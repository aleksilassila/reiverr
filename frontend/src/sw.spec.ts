import { describe, expect, it, vi } from 'vitest';
import source from '../public/sw.js?raw';

const scope = 'https://example.com/reiverr/';

type FetchEvent = { request: Request; respondWith: (response: Promise<Response>) => void };

function loadWorker(fetchImpl: (request: Request) => Promise<Response>) {
	const listeners: Record<string, (event: FetchEvent) => void> = {};
	const stored = new Map<string, Response>();
	const cache = {
		put: vi.fn(async (request: Request, response: Response) => stored.set(request.url, response)),
		addAll: vi.fn()
	};
	const caches = {
		open: async () => cache,
		match: async (request: Request | string) =>
			stored.get(typeof request === 'string' ? new URL(request, scope).href : request.url)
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

		const request = new Request(scope + 'movie/1');
		Object.defineProperty(request, 'mode', { value: 'navigate' });
		const response = await dispatchFetch(request);

		expect(await response?.text()).toBe('shell');
	});
});
