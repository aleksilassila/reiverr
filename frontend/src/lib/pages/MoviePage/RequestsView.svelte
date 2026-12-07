<script lang="ts">
	import type {
		MediaFileDto,
		QualityProfileDto,
		ReleaseDto
	} from '$lib/apis/reiverr/reiverr.openapi';
	import Container from '$lib/components/Container.svelte';
	import FloatingIconButton from '$lib/components/FloatingIconButton.svelte';
	import SelectDialog from '$lib/components/Dialog/SelectDialog.svelte';
	import { backgroundContext } from '$lib/components/GlobalBackground/background-stack.store';
	import HeroTitleInfo from '$lib/components/HeroShowcase/HeroTitleInfo.svelte';
	import { createErrorNotification } from '$lib/components/Notifications/notification.store';
	import RowCheckbox from '$lib/components/RowCheckbox.svelte';
	import SelectField from '$lib/components/SelectField.svelte';
	import SourceList from '$lib/components/SourceList.svelte';
	import StatusTags from '$lib/components/StatusTags.svelte';
	import StorageQuota from '$lib/components/StorageQuota.svelte';
	import { useComponentStack } from '$lib/components/StackRouter/stack-router.store';
	import { PLATFORM_TV, TMDB_BACKDROP_SMALLEST } from '$lib/constants';
	import { downloadsQueries } from '$lib/queries/downloads.queries';
	import { indexersQueries } from '$lib/queries/indexers.queries';
	import { libraryQueries } from '$lib/queries/library.queries';
	import { metadataQueries } from '$lib/queries/metadata.queries';
	import { usePageQuery } from '$lib/queries/page-query';
	import {
		clearMovieSource,
		rejectMovieRelease,
		requestsQueries,
		setMovieRequested,
		setMovieSource,
		updateMovieRequestRule
	} from '$lib/queries/requests.queries';
	import { storageQueries } from '$lib/queries/storage.queries';
	import { confirmQuota } from '$lib/quota';
	import { getOnServer, heldFileOf, releaseOf } from '$lib/request-status';
	import classNames from 'classnames';
	import { ChevronDown, Cross1 } from 'radix-icons-svelte';
	import { getMovieRequestStatus } from './movie-status';

	interface Props {
		tmdbId: string;
	}

	let { tmdbId }: Props = $props();

	// The one setting of a movie: download ahead and keep last watched are for episodes
	const KEEP_FIELD = {
		name: 'Keep watched for',
		description: 'Choose how long the movie is kept after it was watched.',
		options: [
			{ label: 'Off', value: null },
			{ label: '1 day', value: 24 },
			{ label: '1 week', value: 24 * 7 },
			{ label: '1 month', value: 24 * 30 }
		] as { label: string; value: number | null }[]
	};

	const componentStack = useComponentStack();
	const { background } = backgroundContext.getContext();
	const tmdbMovie = usePageQuery(() => metadataQueries.movie(tmdbId));
	const requests = usePageQuery(() => requestsQueries.movie(tmdbId));
	const mediaFiles = usePageQuery(() => libraryQueries.movieMediaFiles(tmdbId));
	const torrents = usePageQuery(() => downloadsQueries.movieTorrents(tmdbId));
	const releases = usePageQuery(() => indexersQueries.movieReleases(tmdbId));
	const storage = usePageQuery(() => storageQueries.user());
	const qualityProfiles = usePageQuery(() => indexersQueries.qualityProfiles());
	let requestStatus = $derived(
		getMovieRequestStatus({
			requests: requests.data,
			mediaFiles: mediaFiles.data,
			torrents: torrents.data,
			qualityProfiles: qualityProfiles.data,
			tmdbMovie: tmdbMovie.data
		})
	);
	let ruleData = $derived(requests.data?.rule);
	let source = $derived(requests.data?.source);
	let usage = $derived(storage.data);

	let keepLabel = $derived(
		KEEP_FIELD.options.find((option) => option.value === (ruleData?.keepWatchedHours ?? null))
			?.label ?? ''
	);

	// A torrent picked for the movie replaces the file the request has
	let heldFile = $derived(heldFileOf(requests.data?.fulfilment, mediaFiles.data));
	let kept = $derived(!!heldFile && heldFile.infoHash !== releaseOf(source)?.infoHash);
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

	function selectKeepOption() {
		if (!ruleData) return;

		componentStack.push({
			component: SelectDialog,
			props: {
				title: KEEP_FIELD.name,
				subtitle: KEEP_FIELD.description,
				options: KEEP_FIELD.options.map((option) => option.label),
				selectedOption: keepLabel,
				handleSelectOption: (label: string) =>
					updateMovieRequestRule(tmdbId, {
						keepWatchedHours:
							KEEP_FIELD.options.find((option) => option.label === label)?.value ?? null
					}).catch((e) =>
						createErrorNotification(
							'Could not update the setting',
							e?.response?.data?.message ?? e?.message
						)
					)
			}
		});
	}

	/** What a new request is expected to take from its source, if it has one */
	let sourceBytes = $derived(
		releaseOf(source)?.size ?? fileList.find((file) => file.id === source?.mediaFileId)?.size ?? 0
	);

	async function request(requested: boolean) {
		if (requested && !(await confirmQuota(sourceBytes))) return;

		await setMovieRequested(tmdbId, requested);
	}

	function toggleRequest() {
		request(!requestStatus.requested).catch((e) =>
			createErrorNotification(
				'Could not update the request',
				e?.response?.data?.message ?? e?.message
			)
		);
	}

	/** Selecting a source requests the movie: the quota is asked for all it is to get, also before there is a request */
	async function selectRelease(release: ReleaseDto) {
		error = '';

		try {
			if (!(await confirmQuota(release.size))) return;

			await setMovieSource(tmdbId, { releaseId: release.id });
		} catch (e) {
			error = errorMessage(e);
		}
	}

	async function selectFile(file: MediaFileDto) {
		error = '';

		try {
			if (!(await confirmQuota(file.size))) return;

			await setMovieSource(tmdbId, { mediaFileId: file.id });
		} catch (e) {
			error = errorMessage(e);
		}
	}

	/** Nothing is asked of the quota: what the quality profile selects is known when it has */
	async function selectQualityProfile(qualityProfile: QualityProfileDto) {
		error = '';

		await setMovieSource(tmdbId, { qualityProfileId: qualityProfile.id }).catch(
			(e) => (error = errorMessage(e))
		);
	}

	async function rejectRelease() {
		error = '';

		await rejectMovieRelease(tmdbId).catch((e) => (error = errorMessage(e)));
	}

	async function clear() {
		error = '';

		await clearMovieSource(tmdbId).catch((e) => (error = errorMessage(e)));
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
	class="relative flex flex-col min-h-screen bg-primary-900/50 h-screen"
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
	<div class="mx-32 mt-16">
		<div class="flex justify-between items-end">
			<div class="min-w-0">
				<HeroTitleInfo overview="" properties={[{ label: 'Select a source to request' }]}>
					{#snippet title()}
						<span class="block truncate leading-tight">{tmdbMovie.data?.title ?? ''}</span>
					{/snippet}
				</HeroTitleInfo>
			</div>
			{#if usage && usage.quotaBytes !== null}
				<StorageQuota
					class="flex-shrink-0 ml-8"
					quotaBytes={usage.quotaBytes}
					usedBytes={usage.heldBytes + usage.pendingBytes}
				/>
			{/if}
		</div>

		<!-- The page starts at the request: the sources arrive later and leave the focus here -->
		<Container direction="horizontal" class="flex space-x-4 mt-6" focusOnMount>
			<SelectField class="flex-[2]" type="transparent" onClickOrSelect={toggleRequest}>
				{#snippet content({ hasFocus })}
					<div class="flex items-center">
						<RowCheckbox
							checked={requestStatus.requested}
							{hasFocus}
							rowToggles
							onToggle={toggleRequest}
						/>
						<div class="ml-4">
							<h1 class="text-secondary-300 font-semibold tracking-wide text-sm">Request</h1>
							<span>{requestStatus.requested ? 'Requested' : 'Not requested'}</span>
						</div>
					</div>
				{/snippet}
				{#snippet icon()}
					<StatusTags tags={requestStatus.tags} direction="right" class="flex-shrink-0 ml-4" />
				{/snippet}
			</SelectField>
			<SelectField
				class="flex-1"
				value={keepLabel}
				disabled={!ruleData}
				onClickOrSelect={selectKeepOption}
				type="transparent"
			>
				{KEEP_FIELD.name}
				{#snippet icon({ size, iconClass })}
					<ChevronDown {size} class={classNames(iconClass)} />
				{/snippet}
			</SelectField>
		</Container>
		<!-- Above the list, where they stay in view however far the list is scrolled -->
		{#if keptHint}
			<div class="text-lg font-medium text-secondary-500 mt-4 line-clamp-1">{keptHint}</div>
		{/if}
		{#if error}
			<div class="text-lg font-medium text-red-400 mt-4">{error}</div>
		{/if}

		<div class="divider mt-4"></div>
	</div>

	<div
		class="overflow-y-auto overflow-x-hidden scrollbar-hide pt-6 pb-16 mx-32"
		style="backface-visibility: hidden"
	>
		<SourceList
			target="movie"
			selection={source}
			files={fileList}
			{releases}
			qualityProfiles={qualityProfiles.data ?? []}
			{onServer}
			onSelectRelease={selectRelease}
			onSelectFile={selectFile}
			onSelectQualityProfile={selectQualityProfile}
			onRejectRelease={rejectRelease}
			onClear={clear}
		/>
	</div>
</Container>
