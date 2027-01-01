<script lang="ts">
	import { networksList } from '$lib/components/Collection/collections';
	import NetworkCard from '$lib/components/Collection/NetworkCard.svelte';
	import Container from '$lib/components/Container.svelte';
	import ContinueWatchingActionsSheet from '$lib/components/ContinueWatchingActionsSheet.svelte';
	import QueryStatus from '$lib/components/QueryStatus.svelte';
	import { backgroundContext } from '$lib/components/GlobalBackground/background-stack.store';
	import TmdbSeriesHeroShowcase from '$lib/components/HeroShowcase/TmdbSeriesHeroShowcase.svelte';
	import { useComponentStack } from '$lib/components/StackRouter/stack-router.store';
	import { catalogQueries } from '$lib/queries/catalog.queries';
	import { usePageQuery } from '$lib/queries/page-query';
	import { queryClient } from '$lib/queries/query-client';
	import { tmdbQueries } from '$lib/queries/tmdb.queries';
	import { scrollIntoView } from '$lib/selectable';
	import { setScrollContext } from '$lib/stores/scroll.store';
	import { setUiVisibilityContext } from '$lib/stores/ui-visibility.store';
	import { TMDB_SERIES_GENRES } from '../apis/tmdb/tmdb-api';
	import { titleBadges } from '../components/Card/title-badges';
	import TmdbCard from '../components/Card/TmdbCard.svelte';
	import Carousel from '../components/Carousel/Carousel.svelte';

	backgroundContext.createContext();
	const componentStack = useComponentStack();
	const continueWatching = usePageQuery(() => catalogQueries.continueWatching('series'));

	const { registrar: registerScroll } = setScrollContext();
	const { visibleStyle } = setUiVisibilityContext();

	const trendingQuery = usePageQuery(() => tmdbQueries.trending('series'));
	const nowStreamingQuery = usePageQuery(() => tmdbQueries.nowStreaming());
	const upcomingQuery = usePageQuery(() => tmdbQueries.upcomingSeries());
	const recommendedQuery = usePageQuery(() => tmdbQueries.recommendedSeries());
	let nowStreaming = $derived(nowStreamingQuery.data);
	let upcomingSeries = $derived(upcomingQuery.data);
	// Trending without what the rows below show, once they have loaded or failed
	let trending = $derived(
		trendingQuery.data && !nowStreamingQuery.isLoading && !upcomingQuery.isLoading
			? trendingQuery.data.filter(
					(p) =>
						!nowStreaming?.find((n) => n.id === p.id) && !upcomingSeries?.find((u) => u.id === p.id)
				)
			: undefined
	);
	let genreIdToMovie = $derived(recommendedQuery.data?.genreIdToMovie ?? {});
	let topGenres = $derived(recommendedQuery.data?.topGenres ?? []);

	// The account's top recommendations, else the upcoming series
	const showcase = queryClient
		.query(tmdbQueries.recommendedSeries())
		.then(({ top10 }) =>
			top10.length
				? top10
				: queryClient.query(tmdbQueries.upcomingSeries()).then((s) => s.slice(0, 10))
		);
</script>

<div class="flex flex-col relative">
	<div use:registerScroll></div>
	<Container class="h-[calc(100vh-12rem)] flex px-32" onEnter={scrollIntoView({ top: 0 })}>
		<TmdbSeriesHeroShowcase series={showcase} />
	</Container>
	<div class="my-16 space-y-8 relative z-10" style={$visibleStyle}>
		{#if continueWatching.data?.length}
			<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
				{#snippet header()}
					<span>Continue Watching</span>
				{/snippet}

				{#each continueWatching.data as item, index (item.tmdbId)}
					<TmdbCard
						{index}
						onEnter={scrollIntoView({ left: 128 })}
						size="lg"
						item={item.tmdbItem}
						progress={item.progress ?? 0}
						badges={titleBadges(item, { nextEpisode: true })}
						onLongPress={() =>
							componentStack.push({
								component: ContinueWatchingActionsSheet,
								props: {
									mediaType: item.mediaType,
									tmdbId: item.tmdbId,
									title: item.tmdbItem.name ?? item.tmdbItem.title ?? ''
								}
							})}
					/>
				{/each}
			</Carousel>
		{:else if continueWatching.error}
			<QueryStatus
				query={continueWatching}
				header="Continue Watching"
				class="px-32"
				onEnter={scrollIntoView({ top: 128 })}
			/>
		{/if}

		{#if trending}
			<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
				{#snippet header()}
					<span>Trending Today</span>
				{/snippet}
				{#each trending as item}
					<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
				{/each}
			</Carousel>
		{:else}
			<QueryStatus
				query={trendingQuery}
				header="Trending Today"
				class="px-32"
				onEnter={scrollIntoView({ top: 128 })}
			/>
		{/if}

		{#if recommendedQuery.data}
			{@const genre = topGenres[0]}
			{@const genreItems = genreIdToMovie[genre || '']}
			{#if genreItems?.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_SERIES_GENRES.find((g) => String(g.id) == genre)?.name}</span>
					{/snippet}
					{#each genreItems || [] as item}
						<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
					{/each}
				</Carousel>
			{/if}
		{:else}
			<QueryStatus
				query={recommendedQuery}
				header="Recommended"
				class="px-32"
				onEnter={scrollIntoView({ top: 128 })}
			/>
		{/if}

		{#if nowStreaming}
			<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
				{#snippet header()}
					<span>Streaming Now</span>
				{/snippet}
				{#each nowStreaming as item}
					<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
				{/each}
			</Carousel>
		{:else}
			<QueryStatus
				query={nowStreamingQuery}
				header="Streaming Now"
				class="px-32"
				onEnter={scrollIntoView({ top: 128 })}
			/>
		{/if}

		{#if recommendedQuery.data}
			{@const genre = topGenres[1]}
			{@const genreItems = genreIdToMovie[genre || '']}
			{#if genreItems?.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_SERIES_GENRES.find((g) => String(g.id) == genre)?.name}</span>
					{/snippet}
					{#each genreItems || [] as item}
						<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
					{/each}
				</Carousel>
			{/if}
		{/if}

		{#if upcomingSeries}
			<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
				{#snippet header()}
					<span>Upcoming Series</span>
				{/snippet}
				{#each upcomingSeries as item}
					<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
				{/each}
			</Carousel>
		{:else}
			<QueryStatus
				query={upcomingQuery}
				header="Upcoming Series"
				class="px-32"
				onEnter={scrollIntoView({ top: 128 })}
			/>
		{/if}

		{#if recommendedQuery.data}
			{@const genre = topGenres[2]}
			{@const genreItems = genreIdToMovie[genre || '']}
			{#if genreItems?.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_SERIES_GENRES.find((g) => String(g.id) == genre)?.name}</span>
					{/snippet}
					{#each genreItems || [] as item}
						<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
					{/each}
				</Carousel>
			{/if}
		{/if}

		{#if recommendedQuery.data}
			{@const genre = topGenres[3]}
			{@const genreItems = genreIdToMovie[genre || '']}
			{#if genreItems?.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_SERIES_GENRES.find((g) => String(g.id) == genre)?.name}</span>
					{/snippet}
					{#each genreItems || [] as item}
						<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
					{/each}
				</Carousel>
			{/if}
		{/if}

		{#if recommendedQuery.data}
			{@const genre = topGenres[4]}
			{@const genreItems = genreIdToMovie[genre || '']}
			{#if genreItems?.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_SERIES_GENRES.find((g) => String(g.id) == genre)?.name}</span>
					{/snippet}
					{#each genreItems || [] as item}
						<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
					{/each}
				</Carousel>
			{/if}
		{/if}

		{#if recommendedQuery.data}
			{@const genre = topGenres[5]}
			{@const genreItems = genreIdToMovie[genre || '']}
			{#if genreItems?.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_SERIES_GENRES.find((g) => String(g.id) == genre)?.name}</span>
					{/snippet}
					{#each genreItems || [] as item}
						<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
					{/each}
				</Carousel>
			{/if}
		{/if}

		<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
			{#snippet header()}
				<span>Networks</span>
			{/snippet}
			{#each networksList as network}
				<NetworkCard onEnter={scrollIntoView({ left: 128 })} {network} />
			{/each}
		</Carousel>

		<!-- GENRES -->
		<!-- TOP RATED -->
		<!-- TRENDING PEOPLE -->
		<!-- Watchlist -->
	</div>
</div>
