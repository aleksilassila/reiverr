import { render } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { topBackground } from '../GlobalBackground/background-stack.store';
import { createErrorNotification } from '../Notifications/notification.store';
import YoutubeVideo from './YoutubeVideo.svelte';

vi.mock('../Notifications/notification.store', () => ({ createErrorNotification: vi.fn() }));

let playerEvents: { onReady: () => void; onError: (event: { data: number }) => void };

beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(topBackground, 'destroyVideo');
	(window as any).YT = {
		Player: class {
			constructor(_id: string, options: { events: typeof playerEvents }) {
				playerEvents = options.events;
			}
			playVideo() {}
			destroy() {}
		}
	};
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	delete (window as any).YT;
});

it('drops a trailer that YouTube refuses', async () => {
	render(YoutubeVideo, { videoId: 'abc' });
	await vi.advanceTimersByTimeAsync(200);

	playerEvents.onError({ data: 153 });

	expect(createErrorNotification).toHaveBeenCalledWith(
		'Could not play trailer',
		'YouTube did not accept the app as the embedding page.'
	);
	expect(topBackground.destroyVideo).toHaveBeenCalledOnce();
});

it('drops a trailer whose player never gets ready', async () => {
	render(YoutubeVideo, { videoId: 'abc' });

	await vi.advanceTimersByTimeAsync(20000);

	expect(topBackground.destroyVideo).toHaveBeenCalledOnce();
});

it('keeps a trailer whose player gets ready', async () => {
	render(YoutubeVideo, { videoId: 'abc' });
	await vi.advanceTimersByTimeAsync(200);

	playerEvents.onReady();
	await vi.advanceTimersByTimeAsync(20000);

	expect(topBackground.destroyVideo).not.toHaveBeenCalled();
});
