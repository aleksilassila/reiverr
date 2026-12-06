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
	import { usePageQuery } from '$lib/queries/page-query';
	import {
		clearMovieSource,
		rejectMovieRelease,
		requestsQueries,
		setMovieSource
	} from '$lib/queries/requests.queries';
	import { confirmQuota } from '$lib/quota';
	import { getOnServer, heldFileOf, releaseOf } from '$lib/request-status';
	import classNames from 'classnames';
	import { Cross1 } from 'radix-icons-svelte';

	interface Props {
		tmdbId: string;
		name: string;
	}

	let { tmdbId, name }: Props = $props();

	const componentStack = useComponentStack();
	const { background } = backgroundContext.getContext();
	const requestsQuery = usePageQuery(() => requestsQueries.movie(tmdbId));
	const mediaFiles = usePageQuery(() => libraryQueries.movieMediaFiles(tmdbId));
	const torrents = usePageQuery(() => downloadsQueries.movieTorrents(tmdbId));
	const releases = usePageQuery(() => indexersQueries.movieReleases(tmdbId));
	const qualityProfiles = usePageQuery(() => indexersQueries.qualityProfiles());

	let selection = $derived(requestsQuery.data?.source);
	// A torrent picked for the movie replaces the file the request has
	let heldFile = $derived(heldFileOf(requestsQuery.data?.fulfilment, mediaFiles.data));
	let kept = $derived(!!heldFile && heldFile.infoHash !== releaseOf(selection)?.infoHash);
	let keptTorrent = $derived(
		kept && heldFile?.infoHash ? torrents.data?.get(heldFile.infoHash) : undefined
	);
	let keptHint = $derived(
		!kept
			? ''
			: keptTorrent
				? `On disk from: ${keptTorrent.title}. Select a torrent or a file to replace it.`
				: 'On disk. Select a torrent or a file to replace it.'
	);

	let error = $state('');
	// The files of the movie in the library, external or imported, which the request can have instead
	let fileList = $derived(mediaFiles.data ?? []);
	// The torrents that have the release already, which selecting downloads nothing anew from
	let onServer = $derived(getOnServer(torrents.data, mediaFiles.data));

	const errorMessage = (e: any): string => e?.response?.data?.message ?? e?.message ?? String(e);

	/** Whether the request downloads from the release: there is one, and a new torrent replaces its file */
	let affected = $derived(requestsQuery.data?.request ? 1 : 0);

	async function select(release: ReleaseDto) {
		error = '';

		try {
			if (!(await confirmQuota(affected * release.size))) return;

			await setMovieSource(tmdbId, { releaseId: release.id });
			componentStack.close();
		} catch (e) {
			error = errorMessage(e);
		}
	}

	async function selectFile(file: MediaFileDto) {
		error = '';

		try {
			if (!(await confirmQuota(affected * file.size))) return;

			await setMovieSource(tmdbId, { mediaFileId: file.id });
			componentStack.close();
		} catch (e) {
			error = errorMessage(e);
		}
	}

	/** Nothing is asked of the quota: what the quality profile selects is known when it has */
	async function selectQualityProfile(qualityProfile: QualityProfileDto) {
		error = '';

		await setMovieSource(tmdbId, { qualityProfileId: qualityProfile.id })
			.then(() => componentStack.close())
			.catch((e) => (error = errorMessage(e)));
	}

	async function rejectRelease() {
		error = '';

		await rejectMovieRelease(tmdbId)
			.then(() => componentStack.close())
			.catch((e) => (error = errorMessage(e)));
	}

	async function clear() {
		error = '';

		await clearMovieSource(tmdbId)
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
				{ label: 'Files and torrents' }
			]}
		/>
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
			target="movie"
			{selection}
			files={fileList}
			{releases}
			qualityProfiles={qualityProfiles.data ?? []}
			{onServer}
			focusOnMount
			onSelectRelease={select}
			onSelectFile={selectFile}
			onSelectQualityProfile={selectQualityProfile}
			onRejectRelease={rejectRelease}
			onClear={clear}
		/>
	</div>
</Container>
