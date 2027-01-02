<script lang="ts">
	import type { TmdbReview } from '$lib/apis/tmdb/tmdb-api';
	import { getScrollParent } from '$lib/scroll-into-view';
	import type { NavigateEvent } from '$lib/selectable';
	import Container from '../Container.svelte';
	import Dialog from './Dialog.svelte';

	interface Props {
		review: TmdbReview;
	}

	let { review }: Props = $props();

	// The text has nothing to focus, so up and down scroll the dialog
	function scrollText(e: NavigateEvent) {
		if (e.direction !== 'up' && e.direction !== 'down') return;
		e.preventNavigation();
		const panel = getScrollParent(e.selectable.getHtmlElement()!, 'vertical', false);
		if (panel) panel.scrollTop += (e.direction === 'down' ? 1 : -1) * (panel.clientHeight / 2);
	}
</script>

<Dialog size="lg">
	<div class="mb-4">
		<h1 class="h4">{review.author}</h1>
		<p class="text-secondary-300">
			{#if review.author_details?.rating}{review.author_details.rating}/10 ·{/if}
			{new Date(review.created_at ?? 0).toLocaleDateString('en-US', {
				year: 'numeric',
				month: 'short',
				day: 'numeric'
			})}
		</p>
	</div>
	<Container class="text-zinc-300 whitespace-pre-line" focusOnMount onNavigate={scrollText}>
		{review.content}
	</Container>
</Dialog>
