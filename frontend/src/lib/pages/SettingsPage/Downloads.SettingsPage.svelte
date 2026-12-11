<script lang="ts">
	import Container from '$components/Container.svelte';
	import type {
		IndexerDto,
		QualityProfileDto,
		SearchSettingsDto
	} from '$lib/apis/reiverr/reiverr.openapi';
	import { downloadsQueries, updateDownloadSettings } from '$lib/queries/downloads.queries';
	import { indexersQueries, updateSearchSettings } from '$lib/queries/indexers.queries';
	import { usePageQuery } from '$lib/queries/page-query';
	import { describeQualityProfile } from '$lib/quality-profile';
	import { scrollIntoView } from '$lib/selectable';
	import classNames from 'classnames';
	import { Pencil2, Plus } from 'radix-icons-svelte';
	import Button from '../../components/Button/Button.svelte';
	import { createModal } from '../../components/Modal/modal.store';
	import SelectField from '../../components/SelectField.svelte';
	import TextField from '../../components/TextField.svelte';
	import Toggle from '../../components/Toggle.svelte';
	import EditIndexerDialog from './EditIndexerDialog.SettingsPage.svelte';
	import EditQualityProfileDialog from './EditQualityProfileDialog.SettingsPage.svelte';

	const indexersQuery = usePageQuery(() => indexersQueries.list());
	const searchSettingsQuery = usePageQuery(() => indexersQueries.searchSettings());
	const qualityProfilesQuery = usePageQuery(() => indexersQueries.qualityProfiles());
	const settingsQuery = usePageQuery(() => downloadsQueries.settings());

	/** What is typed into the seed ratio field, until it is saved */
	let seedRatioInput: string | undefined = $state();
	let seedRatioError = $state('');
	let subtitlesError = $state('');
	let searchSettingsError = $state('');

	let settings = $derived(settingsQuery.data);
	let searchSettings = $derived(searchSettingsQuery.data);
	let savedSeedRatio = $derived(settings ? String(settings.seedRatio) : '');
	let seedRatio = $derived(seedRatioInput ?? savedSeedRatio);

	const errorMessage = (e: any) => e?.response?.data?.message ?? e?.message;

	async function saveSeedRatio() {
		if (!settings) return;
		seedRatioError = '';

		await updateDownloadSettings({ ...settings, seedRatio: Number(seedRatio) })
			.then(() => (seedRatioInput = undefined))
			.catch((e) => (seedRatioError = errorMessage(e)));
	}

	async function saveDownloadSubtitles(downloadSubtitles: boolean) {
		if (!settings) return;
		subtitlesError = '';

		await updateDownloadSettings({ ...settings, downloadSubtitles }).catch(
			(e) => (subtitlesError = errorMessage(e))
		);
	}

	async function saveSearchSettings(change: Partial<SearchSettingsDto>) {
		if (!searchSettings) return;
		searchSettingsError = '';

		await updateSearchSettings({ ...searchSettings, ...change }).catch(
			(e) => (searchSettingsError = errorMessage(e))
		);
	}

	const editIndexer = (current: IndexerDto[], indexer?: IndexerDto) =>
		createModal(EditIndexerDialog, {
			indexers: current,
			indexer
		});

	const editQualityProfile = (indexers: IndexerDto[], qualityProfile?: QualityProfileDto) =>
		createModal(EditQualityProfileDialog, { indexers, qualityProfile });
</script>

<Container>
	<div class="mb-8">
		<h1 class="h3 mb-1">Downloads</h1>
		<p class="body">
			Indexers are searched for the torrents of requested episodes. Downloaded episodes are added to
			the series library folder.
		</p>
	</div>
	{#if indexersQuery.data}
		{@const indexers = indexersQuery.data}
		<Container class="flex flex-col space-y-4 mb-4 max-w-sm">
			{#each indexers as indexer (indexer.id)}
				<SelectField
					value={indexer.name}
					onEnter={scrollIntoView({ vertical: 128 })}
					onClickOrSelect={() => editIndexer(indexers, indexer)}
				>
					Indexer
					{#snippet icon({ size, iconClass })}
						<Pencil2 {size} class={classNames(iconClass)} />
					{/snippet}
				</SelectField>
			{/each}
		</Container>
		<Button
			icon={Plus}
			onEnter={scrollIntoView({ vertical: 128 })}
			onClickOrSelect={() => editIndexer(indexers)}
		>
			Add Indexer
		</Button>
	{:else if indexersQuery.error}
		<p class="error">{errorMessage(indexersQuery.error)}</p>
	{/if}

	{#if searchSettings}
		<Container class="flex flex-col space-y-4 mt-8 max-w-sm">
			<Toggle
				label="Strict manual searches"
				checked={searchSettings.strictManualSearches}
				onChange={(strictManualSearches) => saveSearchSettings({ strictManualSearches })}
			/>
			<Toggle
				label="Strict automatic searches"
				checked={searchSettings.strictAutomaticSearches}
				onChange={(strictAutomaticSearches) => saveSearchSettings({ strictAutomaticSearches })}
			/>
			{#if searchSettingsError}
				<p class="error">{searchSettingsError}</p>
			{/if}
		</Container>
		<p class="body mt-4 max-w-lg">
			A strict search of a series keeps only the torrents named after it. Manual searches list the
			torrents to select from, automatic searches are those of the quality profiles.
		</p>
	{:else if searchSettingsQuery.error}
		<p class="error mt-8">{errorMessage(searchSettingsQuery.error)}</p>
	{/if}

	<div class="mt-8 mb-4">
		<h2 class="h4 mb-1">Quality profiles</h2>
		<p class="body">
			A quality profile selects the torrent of a request. Users select one in place of a torrent.
		</p>
	</div>
	{#if qualityProfilesQuery.data && indexersQuery.data}
		{@const indexers = indexersQuery.data}
		<Container class="flex flex-col space-y-4 mb-4 max-w-lg">
			{#each qualityProfilesQuery.data as qualityProfile (qualityProfile.id)}
				<SelectField
					value={qualityProfile.name}
					onEnter={scrollIntoView({ vertical: 128 })}
					onClickOrSelect={() => editQualityProfile(indexers, qualityProfile)}
				>
					{describeQualityProfile(qualityProfile)}
					{#snippet icon({ size, iconClass })}
						<Pencil2 {size} class={classNames(iconClass)} />
					{/snippet}
				</SelectField>
			{/each}
		</Container>
		<Button
			icon={Plus}
			onEnter={scrollIntoView({ vertical: 128 })}
			onClickOrSelect={() => editQualityProfile(indexers)}
		>
			Add Quality Profile
		</Button>
	{:else if qualityProfilesQuery.error}
		<p class="error">{errorMessage(qualityProfilesQuery.error)}</p>
	{/if}

	{#if settings}
		<Container class="mt-8 max-w-sm">
			<Toggle
				label="Download subtitles found in torrents"
				checked={settings.downloadSubtitles}
				onChange={(e) => saveDownloadSubtitles(e)}
			/>
			{#if subtitlesError}
				<p class="error mt-4">{subtitlesError}</p>
			{/if}
		</Container>
	{:else if settingsQuery.error}
		<p class="error mt-8">{errorMessage(settingsQuery.error)}</p>
	{/if}

	<Container class="flex flex-col space-y-4 mt-8 max-w-sm">
		<TextField
			type="number"
			value={seedRatio}
			onEnter={scrollIntoView({ vertical: 128 })}
			onChange={(e) => (seedRatioInput = e)}
		>
			Seed ratio (uploaded / downloaded, 0 to not seed)
		</TextField>
		{#if seedRatioError}
			<p class="error">{seedRatioError}</p>
		{/if}
	</Container>
	<Button
		class="mt-4"
		disabled={seedRatio === savedSeedRatio}
		action={saveSeedRatio}
		onEnter={scrollIntoView({ vertical: 128 })}
	>
		Save Seed Ratio
	</Button>
</Container>
