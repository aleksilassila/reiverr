<script lang="ts">
	import { _ } from '$lib/i18n';
	import Scrollable from '$lib/components/Carousel/Scrollable.svelte';
	import Container from '$lib/components/Container.svelte';
	import FloatingHeader from '$lib/components/FloatingHeader.svelte';
	import Pill from '$lib/components/Pill.svelte';
	import QuickNav from '$lib/components/QuickNav.svelte';
	import { LETTERS, type Letter } from '$lib/utils';
	import TitleText from '$lib/components/TitleText.svelte';
	import {
		catalogQueries,
		mediaTypeOf,
		type CatalogCategory,
		type CatalogOrderDirection,
		type MyListAvailability,
		type MyListOrder
	} from '$lib/queries/catalog.queries';
	import { loadMore, usePageInfiniteQuery } from '$lib/queries/page-query';
	import { scrollIntoView, scrollToTop } from '$lib/selectable';
	import { createLocalStorageStore } from '$lib/stores/localstorage.store';
	import { getScrollContext } from '$lib/stores/scroll.store';
	import { ArrowDown, ArrowUp } from 'radix-icons-svelte';
	import { titleBadges } from '../../components/Card/title-badges';
	import TmdbCard from '../../components/Card/TmdbCard.svelte';
	import CardGrid from '../../components/CardGrid.svelte';

	interface Props {
		/** The titles of the list with an aired episode left to watch, or with none */
		status: 'unwatched' | 'watched';
	}

	let { status }: Props = $props();

	type Category = 'series' | 'movies';

	const CATEGORIES: { labelKey: string; value: Category }[] = [
		{ labelKey: 'myList.series', value: 'series' },
		{ labelKey: 'myList.movies', value: 'movies' }
	];
	const AVAILABILITIES: { labelKey: string; value: MyListAvailability }[] = [
		{ labelKey: 'myList.available', value: 'available' },
		{ labelKey: 'myList.unavailable', value: 'unavailable' }
	];
	const SORTS: { labelKey: string; value: MyListOrder }[] = [
		{ labelKey: 'myList.lastRelease', value: 'last-release-date' },
		{ labelKey: 'myList.firstRelease', value: 'first-release-date' },
		{ labelKey: 'myList.lastPlayed', value: 'last-played' },
		{ labelKey: 'myList.dateAdded', value: 'date-added' },
		{ labelKey: 'myList.name', value: 'name' }
	];
	// The direction a sort starts in: newest, A to Z
	const NATURAL: Record<MyListOrder, CatalogOrderDirection> = {
		'last-release-date': 'desc',
		'first-release-date': 'desc',
		'last-played': 'desc',
		'date-added': 'desc',
		name: 'asc'
	};

	const { topVisible } = getScrollContext();

	let didMount = $state(false);

	let category: CatalogCategory = $state('all');
	let availability: MyListAvailability | null = $state(null);
	let letter: Letter | null = $state(null);
	const viewSettings = createLocalStorageStore<{
		order: MyListOrder;
		direction: CatalogOrderDirection;
	}>(`my-list-${status}-view-settings`, {
		order: 'last-release-date',
		direction: 'desc'
	});

	const titles = usePageInfiniteQuery(() =>
		catalogQueries.myList({
			status,
			mediaType: mediaTypeOf(category),
			availability: availability ?? undefined,
			letter: letter ?? undefined,
			order: $viewSettings.order,
			direction: $viewSettings.direction
		})
	);

	let items = $derived(titles.data ?? []);

	const errorMessage = (e: any): string => e?.response?.data?.message ?? e?.message ?? String(e);

	// Selecting the category that is shown shows both again
	function filter(selected: Category) {
		category = category === selected ? 'all' : selected;
	}

	// Selecting the availability that is on turns the filter off
	function filterAvailability(selected: MyListAvailability) {
		availability = availability === selected ? null : selected;
	}

	// Selecting the letter that is on turns the filter off
	function filterLetter(index: number) {
		const selected = LETTERS[index] ?? null;
		letter = letter === selected ? null : selected;
	}

	// One sort is always on; selecting it again turns it around
	function selectSort(order: MyListOrder) {
		viewSettings.update((settings) =>
			settings.order === order
				? { ...settings, direction: settings.direction === 'asc' ? 'desc' : 'asc' }
				: { ...settings, order, direction: NATURAL[order] }
		);
	}
</script>

<FloatingHeader visible={$topVisible} class="px-32">
	<h2 class="uppercase text-zinc-300 font-semibold tracking-wider text-base">{$_('nav.myList')}</h2>
	<TitleText title={$_(status === 'unwatched' ? 'myList.unwatched' : 'myList.watched')} size="sm" />
</FloatingHeader>

<Container direction="horizontal" class="min-h-full flex" focusOnMount>
	<Container class="flex-1 min-w-0 pb-16 space-y-8 flex flex-col" focusOnMount>
		{#snippet children({ hasFocus })}
			<div class="h-full flex-1 flex flex-col">
				<Scrollable class="mx-32 flex items-end space-x-8" fadeWidth={3}>
					<div class="flex-shrink-0">
						<div class="uppercase text-secondary-300 font-semibold tracking-wider text-sm mb-2">
							{$_('myList.mediaType')}
						</div>
						<Container direction="horizontal" class="flex space-x-4">
							{#each CATEGORIES as option (option.value)}
								<Pill
									selected={category === option.value}
									onClickOrSelect={() => filter(option.value)}
									onEnter={scrollIntoView({ horizontal: 64 })}
								>
									{$_(option.labelKey)}
								</Pill>
							{/each}
						</Container>
					</div>
					<div class="flex-shrink-0">
						<div class="uppercase text-secondary-300 font-semibold tracking-wider text-sm mb-2">
							{$_('myList.onDisk')}
						</div>
						<Container direction="horizontal" class="flex space-x-4">
							{#each AVAILABILITIES as option (option.value)}
								<Pill
									selected={availability === option.value}
									onClickOrSelect={() => filterAvailability(option.value)}
									onEnter={scrollIntoView({ horizontal: 64 })}
								>
									{$_(option.labelKey)}
								</Pill>
							{/each}
						</Container>
					</div>
					<div class="flex-shrink-0">
						<div class="uppercase text-secondary-300 font-semibold tracking-wider text-sm mb-2">
							{$_('myList.sortBy')}
						</div>
						<Container direction="horizontal" class="flex space-x-4">
							{#each SORTS as option (option.value)}
								<Pill
									selected={$viewSettings.order === option.value}
									onClickOrSelect={() => selectSort(option.value)}
									onEnter={scrollIntoView({ horizontal: 64 })}
								>
									<span class="flex items-center">
										{$_(option.labelKey)}
										{#if $viewSettings.order === option.value}
											{@const SvelteComponent =
												$viewSettings.direction === 'desc' ? ArrowDown : ArrowUp}
											<SvelteComponent size={20} class="ml-2" />
										{/if}
									</span>
								</Pill>
							{/each}
						</Container>
					</div>
				</Scrollable>
				<Container
					focusOnMount={hasFocus || !didMount}
					onMounted={() => {
						didMount = true;
					}}
					defaultFocus
					class="flex-1 flex flex-col"
				>
					{#if items.length}
						<div class="my-6">
							<CardGrid class="px-32" onBack={scrollToTop}>
								{#snippet children({ columns })}
									{#each items as item, index (`${item.mediaType}-${item.tmdbId}`)}
										<TmdbCard
											{index}
											item={item.tmdbItem}
											progress={item.progress ?? 0}
											badges={titleBadges(item, {
												movieOnDisk: true,
												nextEpisode: true
											})}
											onEnter={scrollIntoView({ top: index < columns ? 192 + 64 : 192 })}
										/>
									{/each}
								{/snippet}
							</CardGrid>
							<div {@attach loadMore(titles)}></div>
						</div>
					{:else if titles.isLoading}
						<Container class="h-ghost m-auto px-32">Loading...</Container>
					{:else if titles.error}
						<Container focusOnMount class="h-ghost m-auto px-32 text-red-400">
							{errorMessage(titles.error)}
						</Container>
					{:else}
						<Container focusOnMount class="h-ghost m-auto px-32">
							{#if letter}
								Nothing {status} in your list under {letter}.
							{:else if availability}
								Nothing {status} and {availability} in your list.
							{:else if category !== 'all'}
								No {status} {category} in your list.
							{:else}
								Nothing {status} in your list.
							{/if}
						</Container>
					{/if}
				</Container>
			</div>
		{/snippet}
	</Container>
	<QuickNav
		size="sm"
		class="fixed right-12 inset-y-0 justify-center z-10"
		items={LETTERS}
		selected={letter ? LETTERS.indexOf(letter) : -1}
		onSelect={(e) => filterLetter(e)}
	/>
</Container>
