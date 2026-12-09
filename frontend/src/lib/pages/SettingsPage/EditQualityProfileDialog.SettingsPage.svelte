<script lang="ts">
	import Container from '$components/Container.svelte';
	import type {
		IndexerDto,
		QualityProfileDto,
		SaveQualityProfileDto
	} from '$lib/apis/reiverr/reiverr.openapi';
	import {
		createQualityProfile,
		deleteQualityProfile,
		updateQualityProfile
	} from '$lib/queries/indexers.queries';
	import { RESOLUTIONS } from '$lib/quality-profile';
	import { scrollIntoView } from '$lib/selectable';
	import { formatSize, GIGABYTE } from '$lib/utils';
	import classNames from 'classnames';
	import { ChevronDown, Pencil1, Trash } from 'radix-icons-svelte';
	import Button from '../../components/Button/Button.svelte';
	import Dialog from '../../components/Dialog/Dialog.svelte';
	import SelectDialog from '../../components/Dialog/SelectDialog.svelte';
	import { createModal } from '../../components/Modal/modal.store';
	import Pill from '../../components/Pill.svelte';
	import SelectField from '../../components/SelectField.svelte';
	import { useComponentStack } from '../../components/StackRouter/stack-router.store';
	import TextField from '../../components/TextField.svelte';

	interface Props {
		/** The quality profile to edit; a new one is added without it */
		qualityProfile?: QualityProfileDto | undefined;
		/** The indexers of the server, which a quality profile can be limited to */
		indexers: IndexerDto[];
	}

	let { qualityProfile = undefined, indexers }: Props = $props();

	type SelectKey =
		| 'prefer'
		| 'waitHours'
		| 'codec'
		| 'acceptsHdr'
		| 'maxEpisodeBytes'
		| 'maxMovieBytes'
		| 'minSeeders';
	type SelectOptions<K extends SelectKey> = {
		name: string;
		description: string;
		options: { label: string; value: SaveQualityProfileDto[K] }[];
		/** The label of a value that is none of the options, as one saved through the API */
		format: (value: SaveQualityProfileDto[K]) => string;
	};

	const formatLimit = (bytes: number | null) => (bytes === null ? 'No limit' : formatSize(bytes));
	const SELECTS: { [K in SelectKey]: SelectOptions<K> } = {
		prefer: {
			name: 'Prefer',
			description: 'Which of the accepted releases is selected.',
			options: [
				{ label: 'Best resolution, then most seeders', value: 'resolution' },
				{ label: 'Smallest file', value: 'smallest' },
				{ label: 'Most seeders', value: 'seeders' }
			],
			format: String
		},
		waitHours: {
			name: 'Wait for the best resolution',
			description:
				'A release below the first resolution on the list is selected only after it has been out this long. A release of the first resolution is selected at once.',
			options: [
				{ label: 'Off', value: 0 },
				{ label: '2 hours', value: 2 },
				{ label: '6 hours', value: 6 },
				{ label: '1 day', value: 24 }
			],
			format: (hours) => `${hours} hours`
		},
		codec: {
			name: 'Video codec',
			description: 'Old TV browsers play H.264 only.',
			options: [
				{ label: 'Any', value: 'any' },
				{ label: 'H.264 only', value: 'h264' }
			],
			format: String
		},
		acceptsHdr: {
			name: 'HDR and Dolby Vision',
			description: '',
			options: [
				{ label: 'Rejected', value: false },
				{ label: 'Accepted', value: true }
			],
			format: String
		},
		maxEpisodeBytes: {
			name: 'Largest episode',
			description: 'A season pack is measured by its size divided by its episodes.',
			options: [
				{ label: 'No limit', value: null },
				...[1, 2, 4, 8, 25].map((gb) => ({ label: `${gb} GB`, value: gb * GIGABYTE }))
			],
			format: formatLimit
		},
		maxMovieBytes: {
			name: 'Largest movie',
			description: '',
			options: [
				{ label: 'No limit', value: null },
				...[3, 8, 15, 30, 80].map((gb) => ({ label: `${gb} GB`, value: gb * GIGABYTE }))
			],
			format: formatLimit
		},
		minSeeders: {
			name: 'Fewest seeders',
			description: '',
			options: [1, 5, 20, 100].map((seeders) => ({ label: String(seeders), value: seeders })),
			format: String
		}
	};
	/** The select fields as they are laid out, two to a row */
	const SELECT_ROWS: SelectKey[][] = [
		['prefer', 'waitHours'],
		['codec', 'acceptsHdr'],
		['maxEpisodeBytes', 'maxMovieBytes'],
		['minSeeders']
	];

	const { close } = useComponentStack();

	// A new quality profile gets its id from the server
	const { id, ...fields } = qualityProfile ?? {
		id: undefined,
		name: '',
		resolutions: [1080],
		prefer: 'resolution' as const,
		codec: 'any' as const,
		acceptsHdr: false,
		maxEpisodeBytes: 4 * GIGABYTE,
		maxMovieBytes: 15 * GIGABYTE,
		minSeeders: 5,
		indexerIds: null,
		rejectedWords: ['cam', 'hdcam', 'telesync', 'hdts'],
		waitHours: 0
	};
	const draft: SaveQualityProfileDto = $state(fields);
	/** The rejected words as they are typed, separated by commas */
	let rejectedWords = $state(draft.rejectedWords.join(', '));
	let error = $state('');

	const errorMessage = (e: any): string => e?.response?.data?.message ?? e?.message ?? String(e);

	function labelOf<K extends SelectKey>(key: K): string {
		const select: SelectOptions<K> = SELECTS[key];
		const value = draft[key];

		return select.options.find((option) => option.value === value)?.label ?? select.format(value);
	}

	function openSelect<K extends SelectKey>(key: K) {
		const select: SelectOptions<K> = SELECTS[key];

		createModal(SelectDialog, {
			title: select.name,
			subtitle: select.description,
			options: select.options.map((option) => option.label),
			selectedOption: labelOf(key),
			handleSelectOption: (label: string) => {
				const option = select.options.find((option) => option.label === label);
				if (option) draft[key] = option.value;
			}
		});
	}

	/** At least one resolution stays accepted */
	function toggleResolution(resolution: number) {
		const accepted = draft.resolutions.includes(resolution)
			? draft.resolutions.filter((r) => r !== resolution)
			: [...draft.resolutions, resolution];
		if (accepted.length) draft.resolutions = RESOLUTIONS.filter((r) => accepted.includes(r));
	}

	const usesIndexer = (indexer: IndexerDto) =>
		!draft.indexerIds || (!!indexer.id && draft.indexerIds.includes(indexer.id));

	/** At least one indexer stays in use, and all of them are every indexer, also one added later */
	function toggleIndexer(indexer: IndexerDto) {
		const used = indexers.filter((i) => (i === indexer ? !usesIndexer(i) : usesIndexer(i)));
		if (!used.length) return;

		draft.indexerIds =
			used.length === indexers.length ? null : used.flatMap((i) => (i.id ? [i.id] : []));
	}

	function handleSave() {
		error = '';
		const saved = {
			...draft,
			rejectedWords: rejectedWords
				.split(',')
				.map((word) => word.trim())
				.filter(Boolean)
		};

		return (id ? updateQualityProfile(id, saved) : createQualityProfile(saved)).then(
			() => close(),
			(e) => (error = errorMessage(e))
		);
	}

	function handleDelete(id: string) {
		error = '';

		return deleteQualityProfile(id).then(
			() => close(),
			(e) => (error = errorMessage(e))
		);
	}
</script>

<Dialog size="lg">
	<h1 class="h3">{qualityProfile ? 'Edit Quality Profile' : 'Add Quality Profile'}</h1>
	<p class="body mb-4">Which releases are accepted, and which of them is selected.</p>
	<Container class="flex flex-col space-y-4 mb-8">
		<TextField
			variant="primary-dark"
			value={draft.name}
			onChange={(e) => (draft.name = e)}
			onEnter={scrollIntoView({ vertical: 64 })}
			placeholder="HD 1080p"
		>
			Name
		</TextField>
		<div>
			<div class="text-secondary-300 font-medium tracking-wide text-sm mb-1">Resolutions</div>
			<Container direction="horizontal" class="flex space-x-4">
				{#each RESOLUTIONS as resolution (resolution)}
					<Pill
						type="primary-dark"
						selected={draft.resolutions.includes(resolution)}
						onClickOrSelect={() => toggleResolution(resolution)}
						onEnter={scrollIntoView({ vertical: 64 })}
					>
						{resolution}p
					</Pill>
				{/each}
			</Container>
		</div>
		{#each SELECT_ROWS as row (row[0])}
			<Container direction="horizontal" class="flex space-x-4">
				{#each row as key (key)}
					<!-- The wait is for the first resolution, which only a quality profile that prefers the resolution has -->
					<SelectField
						type="primary-dark"
						class="flex-1 min-w-0"
						value={labelOf(key)}
						disabled={key === 'waitHours' && draft.prefer !== 'resolution'}
						onClickOrSelect={() => openSelect(key)}
						onEnter={scrollIntoView({ vertical: 64 })}
					>
						{SELECTS[key].name}
						{#snippet icon({ size, iconClass })}
							<ChevronDown {size} class={classNames(iconClass)} />
						{/snippet}
					</SelectField>
				{/each}
				{#if row.length === 1}
					<!-- As wide as a field, which its padding and border make wider than the half -->
					<div class="flex-1 px-6 border-2 border-transparent"></div>
				{/if}
			</Container>
		{/each}
		{#if indexers.length}
			<div>
				<div class="text-secondary-300 font-medium tracking-wide text-sm mb-1">Indexers</div>
				<Container direction="horizontal" class="flex flex-wrap -mb-2">
					{#each indexers as indexer (indexer.id)}
						<Pill
							type="primary-dark"
							class="mr-4 mb-2"
							selected={usesIndexer(indexer)}
							onClickOrSelect={() => toggleIndexer(indexer)}
							onEnter={scrollIntoView({ vertical: 64 })}
						>
							{indexer.name}
						</Pill>
					{/each}
				</Container>
			</div>
		{/if}
		<TextField
			variant="primary-dark"
			value={rejectedWords}
			onChange={(e) => (rejectedWords = e)}
			onEnter={scrollIntoView({ vertical: 64 })}
			placeholder="cam, telesync"
		>
			Rejected words (in the name of a release, separated by commas)
		</TextField>
		{#if error}
			<p class="error">{error}</p>
		{/if}
	</Container>

	<Container direction="horizontal" class="flex space-x-4">
		{#if id}
			<Button
				type="primary-dark"
				confirmDanger
				action={() => handleDelete(id)}
				icon={Trash}
				onEnter={scrollIntoView({ vertical: 64 })}
			>
				Delete
			</Button>
		{/if}
		<Button
			defaultFocus
			type="primary-dark"
			class="flex-1"
			action={handleSave}
			icon={Pencil1}
			onEnter={scrollIntoView({ vertical: 64 })}
		>
			Save
		</Button>
	</Container>
</Dialog>
