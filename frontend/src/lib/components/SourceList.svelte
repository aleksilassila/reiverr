<script lang="ts">
	import type {
		MediaFileDto,
		QualityProfileDto,
		ReleaseDto,
		RequestSourceDto
	} from '$lib/apis/reiverr/reiverr.openapi';
	import ListRow from '$lib/components/ListRow.svelte';
	import { describeQualityProfile, describeSelection } from '$lib/quality-profile';
	import { scrollIntoView } from '$lib/selectable';
	import { formatSize } from '$lib/utils';
	import classNames from 'classnames';
	import { Check, Cross2 } from 'radix-icons-svelte';

	interface Props {
		/** What the sources are of. A season is searched for its season packs */
		target: 'season' | 'episode' | 'movie';
		/** The source that is selected for the target itself */
		selection: RequestSourceDto | undefined;
		/** The files of the episode or the movie in the library, which a request can have in place of a torrent */
		files: MediaFileDto[];
		/** The search of the indexers for the target */
		releases: { data: ReleaseDto[] | undefined; isPending: boolean; error: unknown };
		qualityProfiles: QualityProfileDto[];
		/** The torrents that are on the server, by info hash: selecting one downloads nothing anew */
		onServer: Set<string>;
		/** TMDB's dates say the episode, or the season as a whole, has not aired. Only words the texts */
		notAired?: boolean;
		/** The list takes the focus as it mounts and as its rows arrive: at the selected source, else at the first file, else at the first torrent */
		focusOnMount?: boolean;
		onSelectRelease: (release: ReleaseDto) => void;
		onSelectFile: (file: MediaFileDto) => void;
		onClear: () => void;
	}

	let {
		target,
		selection,
		files,
		releases,
		qualityProfiles,
		onServer,
		notAired = false,
		focusOnMount = false,
		onSelectRelease,
		onSelectFile,
		onClear
	}: Props = $props();

	let releaseList = $derived(releases.data ?? []);
	let selectedFile = $derived(files.find((file) => file.id === selection?.mediaFileId));
	let selectedRelease = $derived(
		releaseList.find(
			(release) => !!release.infoHash && release.infoHash === selection?.release?.infoHash
		)
	);
	let otherFiles = $derived(files.filter((file) => file !== selectedFile));
	let otherReleases = $derived(releaseList.filter((release) => release !== selectedRelease));

	const releaseDetails = (release: ReleaseDto) =>
		`${release.seeders} seeders · ${release.peers} peers · ${formatSize(release.size)} · ${release.indexer}`;
	const fileDetails = (file: MediaFileDto) =>
		`${formatSize(file.size)} · ${file.infoHash ? 'On disk' : 'External'}`;
	// The selected release as it was picked, until the list that has it loads; a selected file that is gone says so
	let selectedTitle = $derived(
		selection?.release?.title ?? selectedFile?.fileName ?? 'File not in the library'
	);
	let selectedDetails = $derived(
		selectedRelease
			? releaseDetails(selectedRelease)
			: selectedFile
				? fileDetails(selectedFile)
				: selection?.release
					? `${formatSize(selection.release.size)} · ${selection.release.indexer}`
					: ''
	);

	const errorMessage = (e: any): string => e?.response?.data?.message ?? e?.message ?? String(e);
</script>

{#snippet sourceRow(row: {
	title: string;
	details: string;
	/** A line under the details, as what a quality profile would select */
	extra?: string;
	/** Shown at the edge until the row is focused or hovered */
	note?: string;
	/** Marks the row as the selected one, in place of a note */
	selected?: boolean;
	/** What selecting the row does, shown when it is focused or hovered */
	action?: string;
	focusOnMount?: boolean;
	onSelect?: () => void;
})}
	<ListRow
		onEnter={scrollIntoView({ vertical: 96 })}
		onClickOrSelect={row.onSelect}
		focusOnMount={row.focusOnMount}
	>
		{#snippet children({ hasFocus })}
			<div class="flex-1 min-w-0">
				<div class="text-2xl font-semibold line-clamp-1">{row.title}</div>
				<div class="text-lg font-medium text-secondary-400 mt-1">{row.details}</div>
				{#if row.extra}
					<div class="text-lg font-medium text-primary-200 line-clamp-1">{row.extra}</div>
				{/if}
			</div>
			<!-- Focus and hover turn the note into the action -->
			<div class="flex-shrink-0 ml-4 text-lg font-medium">
				{#if row.selected || row.note}
					<span
						class={classNames('items-center group-hover:hidden', {
							flex: !hasFocus || !row.action,
							hidden: hasFocus && row.action,
							'text-primary-500': row.selected,
							'text-secondary-300': !row.selected
						})}
					>
						{#if row.selected}
							<Check size={24} class="mr-2" />
						{:else}
							{row.note}
						{/if}
					</span>
				{/if}
				{#if row.action}
					<span
						class={classNames(
							'items-center text-primary-500 group-hover:flex',
							hasFocus ? 'flex' : 'hidden'
						)}
					>
						{row.action}
						{#if row.selected}
							<Cross2 size={24} class="ml-2" />
						{/if}
					</span>
				{/if}
			</div>
		{/snippet}
	</ListRow>
{/snippet}

{#if selection}
	<div class="text-lg font-semibold text-secondary-400 mb-4">Selected</div>
	<div class="mb-8">
		{@render sourceRow({
			title: selectedTitle,
			details: selectedDetails,
			selected: true,
			action: 'Unselect',
			focusOnMount,
			onSelect: onClear
		})}
	</div>
{/if}
{#if qualityProfiles.length}
	<div class="text-lg font-semibold text-secondary-400 mb-4">Quality profiles</div>
	<div class="space-y-4 mb-8">
		{#each qualityProfiles as qualityProfile (qualityProfile.id)}
			{@render sourceRow({
				title: qualityProfile.name,
				details: describeQualityProfile(qualityProfile),
				extra: releases.data
					? describeSelection(qualityProfile, releases.data, target, notAired)
					: undefined
			})}
		{/each}
	</div>
{/if}
{#if otherFiles.length}
	<div class="text-lg font-semibold text-secondary-400 mb-4">On disk</div>
	<div class="space-y-4 mb-8">
		{#each otherFiles as file, index (file.id)}
			{@render sourceRow({
				title: file.fileName,
				details: fileDetails(file),
				action: 'Select',
				focusOnMount: focusOnMount && index === 0 && !selection,
				onSelect: () => onSelectFile(file)
			})}
		{/each}
	</div>
{/if}
{#if selection || qualityProfiles.length || otherFiles.length}
	<div class="text-lg font-semibold text-secondary-400 mb-4">
		{target === 'season' ? 'Season packs' : 'Torrents'}
	</div>
{/if}
{#if releases.isPending}
	<div class="text-2xl font-medium text-secondary-400 my-8">Searching indexers...</div>
{:else if releases.error}
	<div class="text-2xl font-medium text-red-400 my-8">{errorMessage(releases.error)}</div>
{:else}
	<div class="space-y-4">
		{#each otherReleases as release, index (release.id)}
			{@render sourceRow({
				title: release.title,
				details: releaseDetails(release),
				note: !!release.infoHash && onServer.has(release.infoHash) ? 'On server' : undefined,
				action: 'Select',
				focusOnMount: focusOnMount && index === 0 && !files.length && !selection,
				onSelect: () => onSelectRelease(release)
			})}
		{/each}
	</div>
	{#if !releaseList.length}
		<div class="text-2xl font-medium text-secondary-400 my-8">
			{#if target === 'season'}
				{notAired
					? 'The season has not aired whole. No season packs yet.'
					: 'No season packs found for this season.'}
			{:else if target === 'episode'}
				{notAired
					? 'The episode has not aired. No torrents yet.'
					: 'No torrents found for this episode.'}
			{:else}
				No torrents found for this movie.
			{/if}
		</div>
	{/if}
{/if}
