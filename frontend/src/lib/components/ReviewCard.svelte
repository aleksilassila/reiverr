<script lang="ts">
	import type { TmdbReview } from '$lib/apis/tmdb/tmdb-api';
	import type { ContainerProps } from '$lib/components/Container.type';
	import { Selectable } from '$lib/selectable';
	import AnimateScale from './AnimateScale.svelte';
	import Container from './Container.svelte';
	import ReviewDialog from './Dialog/ReviewDialog.svelte';
	import { createModal } from './Modal/modal.store';

	type Props = Omit<ContainerProps, 'children'> & {
		review: TmdbReview;
	};

	let { review, ...rest }: Props = $props();

	const selectable = new Selectable();
	const hasFocus = selectable.hasFocus;
</script>

<AnimateScale hasFocus={$hasFocus}>
	<Container
		{...rest}
		class="flex flex-col w-96 h-64 shrink-0 rounded-xl p-6 selectable bg-secondary-800 hover:bg-stone-800 focus-visible:bg-stone-800 text-left cursor-pointer"
		onClickOrSelect={() => createModal(ReviewDialog, { review })}
		{selectable}
		focusOnClick
	>
		<div class="flex items-baseline justify-between mb-2">
			<h1 class="font-semibold line-clamp-1">{review.author}</h1>
			{#if review.author_details?.rating}
				<div class="shrink-0 ml-4 text-zinc-300 font-medium">
					{review.author_details.rating}/10
				</div>
			{/if}
		</div>
		<p class="text-zinc-300 line-clamp-6 whitespace-pre-line">{review.content}</p>
	</Container>
</AnimateScale>
