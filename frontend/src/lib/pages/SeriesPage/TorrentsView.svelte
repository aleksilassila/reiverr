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
	import { getOnServer, heldFileOf, releaseOf } from '$lib/request-status';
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

	let selection = $derived(requests?.sources.get(episodeKey(season, episode ?? 0)));
	// An episode without a source of its own goes by the source of its season
	let seasonSource = $derived(
		episode === undefined || selection ? undefined : requests?.sources.get(episodeKey(season, 0))
	);
	let seasonQualityProfile = $derived(
		qualityProfiles.data?.find(({ id }) => id === seasonSource?.qualityProfileId)
	);
	let seasonSourceName = $derived(
		[seasonQualityProfile?.name, releaseOf(seasonSource)?.title].filter(Boolean).join(' · ')
	);
	// A request that has its file keeps it when another torrent is selected for the season
	let kept = $derived(
		requestList.flatMap((r) => {
			const file = heldFileOf(requests?.fulfilments.get(r.id), mediaFiles.data);
			const selected =
				requests?.sources.get(episodeKey(r.season, r.episode)) ??
				requests?.sources.get(episodeKey(r.season, 0));

			return file && file.infoHash !== releaseOf(selected)?.infoHash ? [file] : [];
		})
	);
	let keptTorrent = $derived(kept[0]?.infoHash ? torrents.data?.get(kept[0].infoHash) : undefined);
	let keptHint = $derived(
		!kept.length
			? ''
			: episode === undefined
				? `${kept.length} ${kept.length === 1 ? 'episode keeps its file' : 'episodes keep their files'}. Select a torrent for an episode to replace it.`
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

	const errorMessage = (e: any): string => e?.response?.data?.message ?? e?.message ?? String(e);

	/** The requests that would download from the release: the episode's, or those of the season without a torrent of their own that do not keep their file */
	let affected = $derived(
		requestList.filter(
			(r) =>
				episode !== undefined ||
				(!requests?.sources.has(episodeKey(r.season, r.episode)) &&
					requests?.fulfilments.get(r.id)?.status !== 'fulfilled')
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

	async function select(release: ReleaseDto) {
		error = '';

		try {
			const bytes =
				affected.length * expectedBytes(release.size, episode !== undefined, episodesInSeason);
			if (!(await confirmQuota(bytes))) return;

			await setSeriesSource(tmdbId, season, episode, { releaseId: release.id });
			componentStack.close();
		} catch (e) {
			error = errorMessage(e);
		}
	}

	async function selectFile(file: MediaFileDto) {
		error = '';

		try {
			if (!(await confirmQuota(affected.length * file.size))) return;

			await setSeriesSource(tmdbId, season, episode, { mediaFileId: file.id });
			componentStack.close();
		} catch (e) {
			error = errorMessage(e);
		}
	}

	/** Nothing is asked of the quota: what the quality profile selects is known when it has */
	async function selectQualityProfile(qualityProfile: QualityProfileDto) {
		error = '';

		await setSeriesSource(tmdbId, season, episode, { qualityProfileId: qualityProfile.id })
			.then(() => componentStack.close())
			.catch((e) => (error = errorMessage(e)));
	}

	async function rejectRelease() {
		error = '';

		await rejectSeriesRelease(tmdbId, season, episode)
			.then(() => componentStack.close())
			.catch((e) => (error = errorMessage(e)));
	}

	async function clear() {
		error = '';

		await clearSeriesSource(tmdbId, season, episode)
			.then(() => componentStack.close())
			.catch((e) => (error = errorMessage(e)));
	}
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
			{selection}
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
