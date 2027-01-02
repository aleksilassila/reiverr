<script lang="ts">
	import type { MediaType } from '$lib/queries/query-client';
	import { usePageQuery } from '$lib/queries/page-query';
	import { rateTitle, tmdbQueries } from '$lib/queries/tmdb.queries';
	import { Star, StarFilled } from 'radix-icons-svelte';
	import Button from './Button/Button.svelte';
	import SelectDialog from './Dialog/SelectDialog.svelte';
	import { createModal } from './Modal/modal.store';
	import { createErrorNotification } from './Notifications/notification.store';

	interface Props {
		mediaType: MediaType;
		tmdbId: number;
	}

	let { mediaType, tmdbId }: Props = $props();

	const REMOVE = 'Remove Rating';
	const rating = usePageQuery(() => tmdbQueries.rating(mediaType, tmdbId));

	function openRatingDialog() {
		const current = rating.data ?? null;
		createModal(SelectDialog, {
			title: 'Rate on TMDB',
			options: [
				...Array.from({ length: 10 }, (_, i) => String(10 - i)),
				...(current ? [REMOVE] : [])
			],
			selectedOption: current ? String(current) : undefined,
			handleSelectOption: (option: string) =>
				rateTitle(mediaType, tmdbId, option === REMOVE ? null : Number(option)).catch((e) =>
					createErrorNotification(
						'Could not save the rating',
						e?.response?.data?.status_message ?? e?.message
					)
				)
		});
	}
</script>

{#if rating.isSuccess}
	<Button icon={rating.data ? StarFilled : Star} onClickOrSelect={openRatingDialog}>
		{rating.data ? `Rated ${rating.data}` : 'Rate'}
	</Button>
{/if}
