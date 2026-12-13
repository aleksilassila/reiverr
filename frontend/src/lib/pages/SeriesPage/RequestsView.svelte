<script lang="ts">
	import type { EpisodeRefDto, RequestRuleDto } from '$lib/apis/reiverr/reiverr.openapi';
	import Container from '$lib/components/Container.svelte';
	import FloatingIconButton from '$lib/components/FloatingIconButton.svelte';
	import SelectDialog from '$lib/components/Dialog/SelectDialog.svelte';
	import { backgroundContext } from '$lib/components/GlobalBackground/background-stack.store';
	import HeroTitleInfo from '$lib/components/HeroShowcase/HeroTitleInfo.svelte';
	import { createErrorNotification } from '$lib/components/Notifications/notification.store';
	import QuickNav from '$lib/components/QuickNav.svelte';
	import RequestRow from '$lib/components/RequestRow.svelte';
	import SelectField from '$lib/components/SelectField.svelte';
	import StorageQuota from '$lib/components/StorageQuota.svelte';
	import { useComponentStack } from '$lib/components/StackRouter/stack-router.store';
	import { PLATFORM_TV, TMDB_BACKDROP_SMALLEST } from '$lib/constants';
	import { downloadsQueries } from '$lib/queries/downloads.queries';
	import { indexersQueries } from '$lib/queries/indexers.queries';
	import { libraryQueries } from '$lib/queries/library.queries';
	import { metadataQueries } from '$lib/queries/metadata.queries';
	import { usePageQuery } from '$lib/queries/page-query';
	import {
		episodeKey,
		requestsQueries,
		setSeriesRequests,
		updateSeriesRequestRule
	} from '$lib/queries/requests.queries';
	import { storageQueries } from '$lib/queries/storage.queries';
	import { userDataQueries } from '$lib/queries/user-data.queries';
	import { confirmQuota, expectedBytes } from '$lib/quota';
	import { quotaBytesOf, releaseOf } from '$lib/request-status';
	import { scrollIntoView } from '$lib/selectable';
	import classNames from 'classnames';
	import { ChevronDown, Cross1 } from 'radix-icons-svelte';
	import SeasonItem from './SeasonItem.svelte';
	import SourcesView from './SourcesView.svelte';

	interface Props {
		tmdbId: string;
	}

	let { tmdbId }: Props = $props();

	type RuleField = {
		key: 'keepNext' | 'keepWatched' | 'keepWatchedHours';
		name: string;
		description: string;
		options: { label: string; value: number | null }[];
	};

	const WATCHED_DESCRIPTION =
		'Choose how past watched episodes are kept. With both limits set, either one keeps a request.';
	const RULE_FIELDS: RuleField[] = [
		{
			key: 'keepNext',
			name: 'Download ahead',
			description:
				'Choose how many episodes from the next unwatched one are requested as you watch. Only episodes with a source are requested: a quality profile, a torrent or a file.',
			options: [
				{ label: 'Off', value: null },
				{ label: 'Next episode', value: 1 },
				{ label: 'Next 2 episodes', value: 2 },
				{ label: 'Next 3 episodes', value: 3 }
			]
		},
		{
			key: 'keepWatched',
			name: 'Keep last watched',
			description: WATCHED_DESCRIPTION,
			options: [
				{ label: 'Off', value: null },
				{ label: '1 episode', value: 1 },
				{ label: '2 episodes', value: 2 },
				{ label: '3 episodes', value: 3 }
			]
		},
		{
			key: 'keepWatchedHours',
			name: 'Keep watched for',
			description: WATCHED_DESCRIPTION,
			options: [
				{ label: 'Off', value: null },
				{ label: '1 day', value: 24 },
				{ label: '1 week', value: 24 * 7 },
				{ label: '1 month', value: 24 * 30 }
			]
		}
	];

	const componentStack = useComponentStack();
	const { background } = backgroundContext.getContext();
	const tmdbSeries = usePageQuery(() => metadataQueries.series(tmdbId));
	const requests = usePageQuery(() => requestsQueries.series(tmdbId));
	const mediaFiles = usePageQuery(() => libraryQueries.seriesMediaFiles(tmdbId));
	const torrents = usePageQuery(() => downloadsQueries.seriesTorrents(tmdbId));
	const storage = usePageQuery(() => storageQueries.user());
	const userData = usePageQuery(() => userDataQueries.series(tmdbId));
	const qualityProfiles = usePageQuery(() => indexersQueries.qualityProfiles());
	let data = $derived({
		requests: requests.data,
		mediaFiles: mediaFiles.data,
		torrents: torrents.data,
		qualityProfiles: qualityProfiles.data,
		tmdbSeries: tmdbSeries.data
	});
	let watchedEpisodes = $derived(
		new Set(
			(userData.data?.playStates ?? [])
				.filter((playState) => playState.watched)
				.map((playState) => episodeKey(playState.season ?? 0, playState.episode ?? 0))
		)
	);
	let ruleData = $derived(requests.data?.rule);
	let upcomingQualityProfile = $derived(
		qualityProfiles.data?.find(({ id }) => id === ruleData?.upcomingQualityProfileId)
	);
	let upcomingSubtitle = $derived.by(() => {
		if (!ruleData?.upcomingQualityProfileId) return 'No quality profile selected';
		const after = requests.data?.upcomingAfter;
		const episodes =
			after && (after.season || after.episode)
				? `for the episodes TMDB adds after S${after.season}E${after.episode}`
				: 'for the episodes TMDB adds';
		return [upcomingQualityProfile?.name, episodes].filter(Boolean).join(' · ');
	});
	let usage = $derived(storage.data);
	// The list opens at the season of the next episode
	let nextSeason = $derived(userData.data?.nextEpisode?.season);

	const seasonItems: SeasonItem[] = $state([]);
	// The season of the focused row, highlighted in the quick navigation
	let activeSeason: number | undefined = $state(undefined);
	let seasons = $derived(tmdbSeries.data?.seasons ?? []);
	let selectedSeason = $derived(
		Math.max(
			0,
			seasons.findIndex((season) => season.season_number === activeSeason)
		)
	);

	const getLabel = (field: RuleField, rule?: RequestRuleDto) =>
		field.options.find((option) => option.value === (rule?.[field.key] ?? null))?.label ?? '';

	function selectRuleOption(field: RuleField) {
		const current = ruleData;
		if (!current) return;

		componentStack.push({
			component: SelectDialog,
			props: {
				title: field.name,
				subtitle: field.description,
				options: field.options.map((option) => option.label),
				selectedOption: getLabel(field, current),
				handleSelectOption: (label: string) =>
					updateSeriesRequestRule(tmdbId, {
						...current,
						[field.key]: field.options.find((option) => option.label === label)?.value ?? null
					}).catch((e) =>
						createErrorNotification(
							'Could not update the setting',
							e?.response?.data?.message ?? e?.message
						)
					)
			}
		});
	}

	function selectUpcomingQualityProfile() {
		const current = ruleData;
		if (!current) return;

		const options: { label: string; id: string | null }[] = [
			{ label: 'Off', id: null },
			...(qualityProfiles.data ?? []).map(({ id, name }) => ({ label: name, id }))
		];
		componentStack.push({
			component: SelectDialog,
			props: {
				title: 'Upcoming episodes',
				subtitle:
					'An episode that TMDB adds later gets this quality profile as its source. The episodes in the list keep what was selected for them.',
				options: options.map((option) => option.label),
				selectedOption: options.find((option) => option.id === current.upcomingQualityProfileId)
					?.label,
				handleSelectOption: (label: string) =>
					updateSeriesRequestRule(tmdbId, {
						...current,
						upcomingQualityProfileId: options.find((option) => option.label === label)?.id ?? null
					}).catch((e) =>
						createErrorNotification(
							'Could not update the setting',
							e?.response?.data?.message ?? e?.message
						)
					)
			}
		});
	}

	/** What a new request of the episode is expected to take from its source, if it has one */
	function sourceBytes({ season, episode }: EpisodeRefDto): number {
		const own = data.requests?.sources.get(episodeKey(season, episode));
		const release = releaseOf(own);
		if (release) return release.size;
		if (own?.mediaFileId) {
			const file = data.mediaFiles?.find((file) => file.id === own.mediaFileId);

			return file ? quotaBytesOf(file, data.requests?.fulfilments.values()) : 0;
		}
		// A quality profile that has selected nothing yet: what it selects is not known
		if (own) return 0;

		const pack = releaseOf(data.requests?.sources.get(episodeKey(season, 0)));
		const episodesInSeason = seasons.find((s) => s.season_number === season)?.episodes?.length;
		return pack ? expectedBytes(pack.size, false, episodesInSeason) : 0;
	}

	async function request(episodes: EpisodeRefDto[], requested: boolean, pinned?: boolean) {
		const bytes = !requested
			? 0
			: episodes
					.filter((e) => !data.requests?.requests.has(episodeKey(e.season, e.episode)))
					.reduce((sum, e) => sum + sourceBytes(e), 0);
		if (!(await confirmQuota(bytes))) return;

		await setSeriesRequests(tmdbId, episodes, requested, pinned);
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
	direction="horizontal"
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
	<QuickNav
		class="absolute left-12 inset-y-0 justify-center"
		items={seasons.map((season) => `S${season.season_number}`)}
		selected={selectedSeason}
		onSelect={(e) => seasonItems[e]?.focus()}
	/>
	<Container class="flex-1 min-h-0 flex flex-col">
		<div class="mx-32 mt-16">
			<div class="flex justify-between items-end">
				<div class="min-w-0">
					<HeroTitleInfo
						overview=""
						properties={[
							{ label: 'Select to request' },
							{ label: 'Hold to pin' },
							{ label: 'Right to choose a source' }
						]}
					>
						{#snippet title()}
							<span class="block truncate leading-tight">
								{tmdbSeries.data?.name ?? ''}
							</span>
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

			<Container direction="horizontal" class="flex space-x-4 mt-6">
				{#each RULE_FIELDS as field (field.key)}
					<SelectField
						class="flex-1"
						value={getLabel(field, ruleData)}
						disabled={!ruleData}
						onClickOrSelect={() => selectRuleOption(field)}
						type="transparent"
					>
						{field.name}
						{#snippet icon({ size, iconClass })}
							<ChevronDown {size} class={classNames(iconClass)} />
						{/snippet}
					</SelectField>
				{/each}
			</Container>

			<div class="divider mt-4"></div>
		</div>

		<!-- Mounted with the user data, which says where the list is entered -->
		{#if seasons.length && !userData.isPending}
			<Container
				focusOnMount
				class="overflow-y-auto overflow-x-hidden scrollbar-hide pb-16 mx-32"
				style="backface-visibility: hidden"
			>
				{#each seasons as season, index (season.season_number)}
					{#if index > 0}
						<div class="divider mt-8"></div>
					{/if}
					<SeasonItem
						bind:this={seasonItems[index]}
						onEnter={() => (activeSeason = season.season_number)}
						{season}
						{data}
						{watchedEpisodes}
						openAtHeading={season.season_number === nextSeason}
						onRequest={(e) =>
							request(e.episodes, e.requested, e.pinned).catch((e) =>
								createErrorNotification(
									'Could not update the request',
									e?.response?.data?.message ?? e?.message
								)
							)}
						onOpenSources={(e) =>
							componentStack.push({ component: SourcesView, props: { tmdbId, ...e } })}
					/>
				{/each}
				{#if ruleData && (qualityProfiles.data?.length || ruleData.upcomingQualityProfileId)}
					<div class="divider mt-8"></div>
					<div class="mt-8">
						<RequestRow
							title="Upcoming episodes"
							subtitle={upcomingSubtitle}
							subtitleDimmed={!ruleData.upcomingQualityProfileId}
							checkboxHidden
							onOpen={selectUpcomingQualityProfile}
							onEnter={scrollIntoView({ vertical: 96 })}
						/>
					</div>
				{/if}
			</Container>
		{:else}
			<div class="h-ghost m-auto">
				{#if tmdbSeries.isPending || userData.isPending}
					Loading...
				{:else}
					Could not load series.
				{/if}
			</div>
		{/if}
	</Container>
</Container>
