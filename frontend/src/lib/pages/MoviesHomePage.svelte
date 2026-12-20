<script lang="ts">
	import CollectionCard from '$lib/components/Collection/CollectionCard.svelte';
	import { collectionsList, companiesList } from '$lib/components/Collection/collections';
	import CompanyCard from '$lib/components/Collection/CompanyCard.svelte';
	import Container from '$lib/components/Container.svelte';
	import ContinueWatchingActionsSheet from '$lib/components/ContinueWatchingActionsSheet.svelte';
	import QueryStatus from '$lib/components/QueryStatus.svelte';
	import { backgroundContext } from '$lib/components/GlobalBackground/background-stack.store';
	import TmdbMoviesHeroShowcase from '$lib/components/HeroShowcase/TmdbMoviesHeroShowcase.svelte';
	import { useComponentStack } from '$lib/components/StackRouter/stack-router.store';
	import { catalogQueries } from '$lib/queries/catalog.queries';
	import { usePageQuery } from '$lib/queries/page-query';
	import { queryClient } from '$lib/queries/query-client';
	import { tmdbQueries } from '$lib/queries/tmdb.queries';
	import { scrollIntoView } from '$lib/selectable';
	import { setScrollContext } from '$lib/stores/scroll.store';
	import { setUiVisibilityContext } from '$lib/stores/ui-visibility.store';
	import { TMDB_MOVIE_GENRES } from '../apis/tmdb/tmdb-api';
	import TmdbCard from '../components/Card/TmdbCard.svelte';
	import Carousel from '../components/Carousel/Carousel.svelte';

	backgroundContext.createContext();
	const componentStack = useComponentStack();

	const continueWatching = usePageQuery(() => catalogQueries.continueWatching('movie'));

	const { registrar: registerScroll } = setScrollContext();
	const { visibleStyle } = setUiVisibilityContext();

	const trendingQuery = usePageQuery(() => tmdbQueries.trending('movie'));
	const digitalReleasesQuery = usePageQuery(() => tmdbQueries.digitalReleases());
	const upcomingQuery = usePageQuery(() => tmdbQueries.upcomingMovies());
	const recommendedQuery = usePageQuery(() => tmdbQueries.recommendedMovies());
	let digitalReleases = $derived(digitalReleasesQuery.data);
	let upcomingMovies = $derived(upcomingQuery.data);
	// Trending without what the upcoming row shows, once that row has loaded or failed
	let trending = $derived(
		trendingQuery.data && !upcomingQuery.isLoading
			? trendingQuery.data.filter((p) => !upcomingMovies?.find((u) => u.id === p.id))
			: undefined
	);
	let genreIdToMovie = $derived(recommendedQuery.data?.genreIdToMovie ?? {});
	// The genres with the most recommendations first
	let genres = $derived(
		Object.keys(genreIdToMovie)
			.map((k) => Number(k))
			.sort((a, b) => (genreIdToMovie[b]?.length || 0) - (genreIdToMovie[a]?.length || 0))
	);

	// The account's top recommendations, else the upcoming movies
	const showcase = queryClient
		.query(tmdbQueries.recommendedMovies())
		.then(({ top10 }) =>
			top10.length
				? top10
				: queryClient.query(tmdbQueries.upcomingMovies()).then((m) => m.slice(0, 10))
		);

	// const travisBellCollections: Promise<Collection[]> = tmdbApi.v3
	// 	.accountLists('travisbell')
	// 	.then((lists) => {
	// 		return (
	// 			lists.data.results?.map((l) => ({
	// 				id: Number(l.id),
	// 				name: String(l.name),
	// 				route: String(l.id),
	// 				backdropUrl: l.poster_path ? `${TMDB_BACKDROP_SMALL}${l.poster_path}` : undefined
	// 			})) || []
	// 		);
	// 	});
</script>

<div class="flex flex-col relative">
	<div use:registerScroll></div>
	<Container class="h-[calc(100vh-12rem)] flex px-32" onEnter={scrollIntoView({ top: 0 })}>
		<TmdbMoviesHeroShowcase movies={showcase} />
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
					<span>Trending</span>
				{/snippet}
				{#each trending as item}
					<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
				{/each}
			</Carousel>
		{:else}
			<QueryStatus
				query={trendingQuery}
				header="Trending"
				class="px-32"
				onEnter={scrollIntoView({ top: 128 })}
			/>
		{/if}

		{#if recommendedQuery.data}
			{@const genre = genres[0] || -1}
			{@const items = genreIdToMovie[genre] || []}
			{#if items.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_MOVIE_GENRES.find((g) => g.id == genre)?.name}</span>
					{/snippet}
					{#each items as item}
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

		{#if digitalReleases}
			<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
				{#snippet header()}
					<span>New Digital Releases</span>
				{/snippet}
				{#each digitalReleases as item}
					<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
				{/each}
			</Carousel>
		{:else}
			<QueryStatus
				query={digitalReleasesQuery}
				header="New Digital Releases"
				class="px-32"
				onEnter={scrollIntoView({ top: 128 })}
			/>
		{/if}

		{#if recommendedQuery.data}
			{@const genre = genres[1] || -1}
			{@const items = genreIdToMovie[genre] || []}
			{#if items.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_MOVIE_GENRES.find((g) => g.id == genre)?.name}</span>
					{/snippet}
					{#each items as item}
						<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
					{/each}
				</Carousel>
			{/if}
		{/if}

		{#if upcomingMovies}
			<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
				{#snippet header()}
					<span>Upcoming Movies</span>
				{/snippet}
				{#each upcomingMovies as item}
					<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
				{/each}
			</Carousel>
		{:else}
			<QueryStatus
				query={upcomingQuery}
				header="Upcoming Movies"
				class="px-32"
				onEnter={scrollIntoView({ top: 128 })}
			/>
		{/if}

		{#if recommendedQuery.data}
			{@const genre = genres[2] || -1}
			{@const items = genreIdToMovie[genre] || []}
			{#if items.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_MOVIE_GENRES.find((g) => g.id == genre)?.name}</span>
					{/snippet}
					{#each items as item}
						<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
					{/each}
				</Carousel>
			{/if}
		{/if}

		{#if recommendedQuery.data}
			{@const genre = genres[3] || -1}
			{@const items = genreIdToMovie[genre] || []}
			{#if items.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_MOVIE_GENRES.find((g) => g.id == genre)?.name}</span>
					{/snippet}
					{#each items as item}
						<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
					{/each}
				</Carousel>
			{/if}
		{/if}

		<!-- {#await travisBellCollections then travisBellCollections}
			<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
				<span slot="header">Collections</span>
				{#each travisBellCollections as collection}
					<CollectionCard onEnter={scrollIntoView({ left: 128 })} {collection} />
				{/each}
			</Carousel>
		{/await} -->

		<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
			{#snippet header()}
				<span>Collections</span>
			{/snippet}
			{#each collectionsList as collection}
				<CollectionCard onEnter={scrollIntoView({ left: 128 })} {collection} />
			{/each}
		</Carousel>

		{#if recommendedQuery.data}
			{@const genre = genres[4] || -1}
			{@const items = genreIdToMovie[genre] || []}
			{#if items.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_MOVIE_GENRES.find((g) => g.id == genre)?.name}</span>
					{/snippet}
					{#each items as item}
						<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
					{/each}
				</Carousel>
			{/if}
		{/if}

		{#if recommendedQuery.data}
			{@const genre = genres[5] || -1}
			{@const items = genreIdToMovie[genre] || []}
			{#if items.length}
				<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
					{#snippet header()}
						<span>{TMDB_MOVIE_GENRES.find((g) => g.id == genre)?.name}</span>
					{/snippet}
					{#each items as item}
						<TmdbCard onEnter={scrollIntoView({ left: 128 })} size="lg" {item} />
					{/each}
				</Carousel>
			{/if}
		{/if}

		<Carousel scrollClass="px-32" onEnter={scrollIntoView({ top: 128 })}>
			{#snippet header()}
				<span>Production Companies</span>
			{/snippet}
			{#each companiesList as company}
				<CompanyCard onEnter={scrollIntoView({ left: 128 })} {company} />
			{/each}
		</Carousel>

		<!-- GENRES -->
		<!-- TOP RATED -->
		<!-- TRENDING PEOPLE -->
		<!-- Watchlist -->
	</div>
</div>
