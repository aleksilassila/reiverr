<script lang="ts">
	import type {
		MediaFileDto,
		QualityProfileDto,
		ReleaseDto
	} from '$lib/apis/reiverr/reiverr.openapi';
	import Container from '$lib/components/Container.svelte';
	import FloatingIconButton from '$lib/components/FloatingIconButton.svelte';
	import HeroTitleInfo from '$lib/components/HeroShowcase/HeroTitleInfo.svelte';
	import { backgroundContext } from '$lib/components/GlobalBackground/background-stack.store';
	import SourceList from '$lib/components/SourceList.svelte';
	import { useComponentStack } from '$lib/components/StackRouter/stack-router.store';
	import { PLATFORM_TV, TMDB_BACKDROP_SMALLEST } from '$lib/constants';
	import { downloadsQueries } from '$lib/queries/downloads.queries';
	import { indexersQueries } from '$lib/queries/indexers.queries';
	import { libraryQueries } from '$lib/queries/library.queries';
	import { metadataQueries } from '$lib/queries/metadata.queries';
	import { usePageQuery } from '$lib/queries/page-query';
	import {
		clearSeriesSource,
		episodeKey,
		rejectSeriesRelease,
		requestsQueries,
		setSeriesSource
	} from '$lib/queries/requests.queries';
	import { confirmQuota, expectedBytes } from '$lib/quota';
	import { getOnServer, keptFileOf, quotaBytesOf, releaseOf } from '$lib/request-status';
	import { errorMessage } from '$lib/utils';
	import classNames from 'classnames';
	import { Cross1 } from 'radix-icons-svelte';

	interface Props {
		tmdbId: string;
		season: number;
		/** Season packs are listed when there is no episode */
		episode?: number | undefined;
		name: string;
	}

	let { tmdbId, season, episode = undefined, name }: Props = $props();

	const componentStack = useComponentStack();
	const { background } = backgroundContext.getContext();
	const requestsQuery = usePageQuery(() => requestsQueries.series(tmdbId));
	const mediaFiles = usePageQuery(() => libraryQueries.seriesMediaFiles(tmdbId));
	const torrents = usePageQuery(() => downloadsQueries.seriesTorrents(tmdbId));
	const tmdbSeries = usePageQuery(() => metadataQueries.series(tmdbId));
	const releases = usePageQuery(() => indexersQueries.seriesReleases(tmdbId, season, episode));
	const qualityProfiles = usePageQuery(() => indexersQueries.qualityProfiles());
	let requests = $derived(requestsQuery.data);
	// The requests of the season or the episode
	let requestList = $derived(
		[...(requests?.requests.values() ?? [])].filter(
			(r) => r.season === season && (episode === undefined || r.episode === episode)
		)
	);

	let source = $derived(requests?.sources.get(episodeKey(season, episode ?? 0)));
	// An episode without a source of its own goes by the source of its season
	let seasonSource = $derived(
		episode === undefined || source ? undefined : requests?.sources.get(episodeKey(season, 0))
	);
	let seasonQualityProfile = $derived(
		qualityProfiles.data?.find(({ id }) => id === seasonSource?.qualityProfileId)
	);
	let seasonSourceName = $derived(
		[seasonQualityProfile?.name, releaseOf(seasonSource)?.title].filter(Boolean).join(' · ')
	);
	// A request keeps the file it has while its source gives it nothing. For a season: the requests that go by its source
	let kept = $derived(
		requestList.flatMap((r) => {
			const own = requests?.sources.get(episodeKey(r.season, r.episode));
			if (episode === undefined && own) return [];

			const selected = own ?? requests?.sources.get(episodeKey(r.season, 0));
			const file = keptFileOf(requests?.fulfilments.get(r.id), mediaFiles.data, selected);

			return file ? [file] : [];
		})
	);
	let keptTorrent = $derived(kept[0]?.infoHash ? torrents.data?.get(kept[0].infoHash) : undefined);
	let keptHint = $derived(
		!kept.length
			? ''
			: episode === undefined
				? `${kept.length} ${kept.length === 1 ? 'episode keeps its file' : 'episodes keep their files'} until a season pack is selected.`
				: keptTorrent
					? `On disk from: ${keptTorrent.title}. Select a torrent or a file to replace it.`
					: 'On disk. Select a torrent or a file to replace it.'
	);

	let error = $state('');
	// The files of the episode in the library, external or imported, which a request can have instead
	let fileList = $derived(
		(mediaFiles.data ?? []).filter(
			(file) => episode !== undefined && file.season === season && file.episodes.includes(episode)
		)
	);
	// The torrents that have the release already, which selecting downloads nothing anew from
	let onServer = $derived(getOnServer(torrents.data, mediaFiles.data));

	/** The requests that would download from the release: the episode's, or those of the season without a source of their own */
	let affected = $derived(
		requestList.filter(
			(r) => episode !== undefined || !requests?.sources.has(episodeKey(r.season, r.episode))
		)
	);
	let tmdbEpisodes = $derived(
		tmdbSeries.data?.seasons?.find((s) => s.season_number === season)?.episodes
	);
	let episodesInSeason = $derived(tmdbEpisodes?.length);
	// By TMDB's dates, which only word the texts: the episode, or for a season pack some episode of the season
	let notAired = $derived(
		(tmdbEpisodes ?? []).some(
			(e) =>
				(episode === undefined || e.episode_number === episode) &&
				!!e.air_date &&
				new Date(e.air_date) > new Date()
		)
	);

	/** Clears the error and closes the page when the action is done, else shows the one it fails with. The quota is asked for the bytes first */
	async function run(action: () => Promise<unknown>, quotaBytes = 0) {
		error = '';

		try {
			if (!(await confirmQuota(quotaBytes))) return;

			await action();
			componentStack.close();
		} catch (e) {
			error = errorMessage(e);
		}
	}

	const select = (release: ReleaseDto) =>
		run(
			() => setSeriesSource(tmdbId, season, episode, { releaseId: release.id }),
			affected.length * expectedBytes(release.size, episode !== undefined, episodesInSeason)
		);
	const selectFile = (file: MediaFileDto) =>
		run(
			() => setSeriesSource(tmdbId, season, episode, { mediaFileId: file.id }),
			affected.length * quotaBytesOf(file, requests?.fulfilments.values())
		);
	/** Nothing is asked of the quota: what the quality profile selects is known when it has */
	const selectQualityProfile = (qualityProfile: QualityProfileDto) =>
		run(() => setSeriesSource(tmdbId, season, episode, { qualityProfileId: qualityProfile.id }));
	const rejectRelease = () => run(() => rejectSeriesRelease(tmdbId, season, episode));
	const clear = () => run(() => clearSeriesSource(tmdbId, season, episode));
</script>

<div class="fixed inset-0 scale-110 z-[-1]">
	<div
		class="absolute inset-0 bg-secondary-900 bg-center bg-cover bg-no-repeat blur-md brightness-[0.2] saturate-50"
		style={$background?.backdropUri
			? `background-image: url('${TMDB_BACKDROP_SMALLEST}${$background?.backdropUri}');`
			: ''}
	></div>
</div>

<Container
	class={classNames('relative flex flex-col min-h-screen bg-primary-900/50 h-screen')}
	onBack={(e) => {
		componentStack.close();
		e.stopPropagation();
	}}
>
	{#if !PLATFORM_TV}
		<div class="absolute top-8 right-8">
			<FloatingIconButton onclick={() => componentStack.close()}>
				<Cross1 size={24} />
			</FloatingIconButton>
		</div>
	{/if}
	<Container class="mx-32 mt-16">
		<HeroTitleInfo
			title={name}
			overview=""
			properties={[
				...(qualityProfiles.data?.length ? [{ label: 'Quality profiles' }] : []),
				{ label: episode === undefined ? 'Season packs' : 'Files and torrents' }
			]}
		/>
		{#if seasonSource}
			<div class="text-lg font-medium text-secondary-500 mt-4 line-clamp-1">
				{seasonSource.qualityProfileId ? 'From the season' : 'From the season pack'}: {seasonSourceName}
			</div>
		{/if}
		{#if keptHint}
			<div class="text-lg font-medium text-secondary-500 mt-1 line-clamp-1">{keptHint}</div>
		{/if}
		{#if error}
			<div class="text-lg font-medium text-red-400 mt-4">{error}</div>
		{/if}

		<div class="divider mt-4"></div>
	</Container>

	<div
		class="overflow-y-auto overflow-x-hidden scrollbar-hide pt-6 pb-16 mx-32"
		style="backface-visibility: hidden"
	>
		<SourceList
			target={episode === undefined ? 'season' : 'episode'}
			{source}
			{seasonSource}
			files={fileList}
			{releases}
			qualityProfiles={qualityProfiles.data ?? []}
			{onServer}
			focusOnMount
			{notAired}
			onSelectRelease={select}
			onSelectFile={selectFile}
			onSelectQualityProfile={selectQualityProfile}
			onRejectRelease={rejectRelease}
			onClear={clear}
		/>
	</div>
</Container>
