<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import type {
		MediaFileDto,
		QualityProfileDto,
		ReleaseDto
	} from '$lib/apis/reiverr/reiverr.openapi';
	import Button from '$lib/components/Button/Button.svelte';
	import Card from '$lib/components/Card/Card.svelte';
	import CardPlaceholder from '$lib/components/Card/CardPlaceholder.svelte';
	import Carousel from '$lib/components/Carousel/Carousel.svelte';
	import Checkbox from '$lib/components/Checkbox.svelte';
	import Container from '$lib/components/Container.svelte';
	import FloatingHeader from '$lib/components/FloatingHeader.svelte';
	import ConfirmDialog from '$lib/components/Dialog/ConfirmDialog.svelte';
	import FolderPickerDialog from '$lib/components/Dialog/FolderPickerDialog.svelte';
	import SelectDialog from '$lib/components/Dialog/SelectDialog.svelte';
	import IconButton from '$lib/components/IconButton.svelte';
	import IconToggle from '$lib/components/IconToggle.svelte';
	import ListRow from '$lib/components/ListRow.svelte';
	import Marquee from '$lib/components/Marquee.svelte';
	import { createModal } from '$lib/components/Modal/modal.store';
	import {
		createErrorNotification,
		createInfoNotification
	} from '$lib/components/Notifications/notification.store';
	import Pill from '$lib/components/Pill.svelte';
	import PlayButton from '$lib/components/PlayButton.svelte';
	import ProgressBar from '$lib/components/ProgressBar.svelte';
	import QuickNav from '$lib/components/QuickNav.svelte';
	import RequestRow from '$lib/components/RequestRow.svelte';
	import ReviewCard from '$lib/components/ReviewCard.svelte';
	import { LETTERS } from '$lib/utils';
	import RowCheckbox from '$lib/components/RowCheckbox.svelte';
	import SelectButtonGroup from '$lib/components/SelectButtonGroup.svelte';
	import SelectField from '$lib/components/SelectField.svelte';
	import SelectItem from '$lib/components/SelectItem.svelte';
	import SourceList from '$lib/components/SourceList.svelte';
	import StatusTags from '$lib/components/StatusTags.svelte';
	import StorageQuota from '$lib/components/StorageQuota.svelte';
	import { useTabs } from '$lib/components/Tab/Tab';
	import Tab from '$lib/components/Tab/Tab.svelte';
	import TabContainer from '$lib/components/Tab/TabContainer.svelte';
	import TabItem from '$lib/components/Tab/TabItem.svelte';
	import Tag from '$lib/components/Tag.svelte';
	import TextField from '$lib/components/TextField.svelte';
	import Toggle from '$lib/components/Toggle.svelte';
	import { scrollIntoView } from '$lib/selectable';
	import { GIGABYTE } from '$lib/utils';
	import type { MediaStatusTags, StatusTag } from '$lib/components/status-tags';
	import { setScrollContext } from '$lib/stores/scroll.store';
	import {
		ArrowRight,
		Bookmark,
		Check,
		ChevronDown,
		Clock,
		Download,
		EnterFullScreen,
		ExclamationTriangle,
		File,
		Heart,
		MagnifyingGlass,
		Plus,
		Trash,
		Video
	} from 'radix-icons-svelte';
	import ColorSwatch from './ColorSwatch.svelte';
	import UiSheet from './UiSheet.svelte';
	import VolumeControl from '$lib/components/VideoPlayer/VolumeControl.svelte';

	// The classes are written out in full, since Tailwind only generates the ones it finds
	const COLORS = [
		{
			name: 'primary',
			swatches: [
				{ label: '50', background: 'bg-primary-50' },
				{ label: '100', background: 'bg-primary-100' },
				{ label: '200', background: 'bg-primary-200' },
				{ label: '300', background: 'bg-primary-300' },
				{ label: '400', background: 'bg-primary-400' },
				{ label: '500', background: 'bg-primary-500' },
				{ label: '600', background: 'bg-primary-600' },
				{ label: '700', background: 'bg-primary-700' },
				{ label: '800', background: 'bg-primary-800' },
				{ label: '900', background: 'bg-primary-900' },
				{ label: '950', background: 'bg-primary-950' }
			]
		},
		{
			name: 'secondary',
			swatches: [
				{ label: '50', background: 'bg-secondary-50' },
				{ label: '100', background: 'bg-secondary-100' },
				{ label: '200', background: 'bg-secondary-200' },
				{ label: '300', background: 'bg-secondary-300' },
				{ label: '400', background: 'bg-secondary-400' },
				{ label: '500', background: 'bg-secondary-500' },
				{ label: '600', background: 'bg-secondary-600' },
				{ label: '700', background: 'bg-secondary-700' },
				{ label: '800', background: 'bg-secondary-800' },
				{ label: '900', background: 'bg-secondary-900' },
				{ label: '950', background: 'bg-secondary-950' }
			]
		},
		{
			name: 'other',
			swatches: [
				{ label: 'darken', background: 'bg-darken' },
				{ label: 'lighten', background: 'bg-lighten' },
				{ label: 'highlight-foreground', background: 'bg-highlight-foreground' },
				{ label: 'highlight-background', background: 'bg-highlight-background' }
			]
		}
	];

	const SELECT_OPTIONS = [
		{ label: 'First', value: 'first' },
		{ label: 'Second', value: 'second' },
		{ label: 'Third', value: 'third' }
	];

	const REVIEWS = [
		{
			id: 'rated',
			author: 'A reviewer',
			author_details: { rating: 8 },
			created_at: '2024-03-01T12:00:00.000Z',
			content:
				'A review with a rating.\n\n' +
				'It goes on long enough to be cut off on the card. '.repeat(40)
		},
		{
			id: 'unrated',
			author: 'Another reviewer',
			created_at: '2024-03-02T12:00:00.000Z',
			content: 'A short review without a rating.'
		}
	];

	const CARDS = [
		{ title: 'Card', progress: 0 },
		{ title: 'In progress', progress: 0.3 },
		{ title: 'Almost done', progress: 0.8 },
		{ title: 'Fourth', progress: 0 },
		{ title: 'Fifth', progress: 0 },
		{ title: 'Sixth', progress: 0 },
		{ title: 'Seventh', progress: 0 },
		{ title: 'Eighth', progress: 0 }
	];

	const BACKDROPS = [
		'https://image.tmdb.org/t/p/w300/mU7l9UaEItxHbg2YBNs0sHjoFVY.jpg',
		'https://image.tmdb.org/t/p/w780/4NBYDOnEjAzyuP7CMkD5s7fs44K.jpg',
		'https://image.tmdb.org/t/p/w300/nNt41AqlnyLMgtiyfiVuS2O8ES9.jpg',
		'https://image.tmdb.org/t/p/w300/enVrO8TRkdT8dmYXTfI4sEjR5Kp.jpg',
		'https://image.tmdb.org/t/p/w300/1xfNJ0DE8MrLagLWHc3fYGfdgTU.jpg'
	];

	const { registrar: registerScroll, topVisible } = setScrollContext();
	const scroll = scrollIntoView({ vertical: 128 });
	const wait = () => new Promise((resolve) => setTimeout(resolve, 1500));

	const tab = useTabs(0);
	let quickNav = $state(0);
	let quickNavLetter = $state(-1);
	let pill = $state('first');
	let selected = $state('first');
	let selectedItem: string | undefined = $state(undefined);
	let toggled = $state(true);
	let checked = $state(false);
	let smallChecked = $state(false);
	let requested = $state(true);
	let text = $state('');
	let backdrop = $state(0);
	const TAG_SIZES: ('md' | 'sm')[] = ['md', 'sm'];
	const FULFILLED: StatusTag = { label: 'Fulfilled', icon: Check, type: 'default' };
	const AUTOMATIC: StatusTag = { label: 'Automatic', icon: Clock, type: 'secondary' };
	const DOWNLOADING: StatusTag = {
		label: 'Downloading 42%',
		shortLabel: '42%',
		icon: Download,
		type: 'progress'
	};
	const FAILED: StatusTag = {
		label: 'Not in torrent',
		detail: 'The torrent has no file for this episode',
		icon: ExclamationTriangle,
		type: 'error'
	};
	const ON_DISK: StatusTag = { label: 'On disk', icon: File, type: 'secondary' };
	// A request whose quality profile has selected no release yet
	const SEARCHING: StatusTag = { label: 'Searching', icon: MagnifyingGlass, type: 'progress' };
	const WAITING_FOR_BETTER: StatusTag = {
		label: 'Waiting for 1080p · 4h',
		shortLabel: '4h',
		icon: Clock,
		type: 'default'
	};
	const AIRS: StatusTag = { label: 'Airs in 2d', shortLabel: '2d', icon: Clock, type: 'secondary' };
	const WAITING: StatusTag = { label: 'Waiting for release', icon: Clock, type: 'default' };
	const WAITING_FOR_PACK: StatusTag = {
		label: 'Waiting for a season pack',
		icon: Clock,
		type: 'default'
	};
	const NO_MATCH: StatusTag = { label: 'No match', icon: ExclamationTriangle, type: 'error' };
	const WAITING_ROWS: { title: string; statusTags: MediaStatusTags }[] = [
		{ title: 'S2E1 - The indexers are yet to be searched', statusTags: { primary: SEARCHING } },
		{
			title: 'S2E2 - A lesser release is out, a better one is waited for',
			statusTags: { primary: WAITING_FOR_BETTER, secondary: ON_DISK }
		},
		{ title: 'S2E3 - Nothing is accepted yet', statusTags: { primary: WAITING } },
		{ title: 'S2E4 - Not aired', statusTags: { primary: AIRS } },
		{
			title: 'S2E5 - From the quality profile of the season',
			statusTags: { primary: WAITING_FOR_PACK }
		},
		{ title: 'S2E6 - Aired over a week ago, nothing accepted', statusTags: { primary: NO_MATCH } }
	];
	const CLEANUP: StatusTag = {
		label: 'Deleted in 6h',
		shortLabel: '6h',
		icon: Trash,
		type: 'error'
	};

	type Row = ComponentProps<typeof RequestRow> & { title: string; statusTags: MediaStatusTags };
	let rows: Row[] = $state([
		{
			title: 'S1E1 - Fulfilled, watched, pinned',
			subtitle: 'Some.Show.S01.1080p.WEB-DL.x264-GROUP',
			statusTags: { primary: FULFILLED },
			watched: true,
			checked: true,
			pinned: true
		},
		{
			title: 'S1E2 - Downloading, with another file on disk',
			subtitle: 'Some.Show.S01.1080p.WEB-DL.x264-GROUP',
			statusTags: { primary: DOWNLOADING, secondary: ON_DISK },
			checked: true
		},
		{
			title: 'S1E3 - Failed, with a file the cleanup deletes',
			subtitle: 'Some.Show.S01E03.1080p.WEB-DL.x264-GROUP',
			statusTags: { primary: FAILED, secondary: CLEANUP },
			checked: true
		},
		{
			title: 'S1E4 - Not requested, requested later by download ahead',
			subtitle: 'Some.Show.S01.1080p.WEB-DL.x264-GROUP',
			subtitleDimmed: true,
			statusTags: { primary: AUTOMATIC },
			checked: false
		},
		{
			title: 'S1E5 - Not requested, on disk',
			subtitle: 'Some.Show.S01.1080p.WEB-DL.x264-GROUP',
			subtitleDimmed: true,
			statusTags: { secondary: ON_DISK },
			checked: false
		},
		{
			title: 'S1E6 - Not requested, deleted by the cleanup',
			subtitle: 'Some.Show.S01.1080p.WEB-DL.x264-GROUP',
			subtitleDimmed: true,
			statusTags: { secondary: CLEANUP },
			checked: false
		},
		{
			title: 'S1E7 - Not requested',
			subtitle: 'Some.Show.S01.1080p.WEB-DL.x264-GROUP',
			subtitleDimmed: true,
			statusTags: {},
			checked: false
		},
		{
			title: 'S1E8 - Not requested, watched: pinned when requested',
			subtitle: 'Some.Show.S01.1080p.WEB-DL.x264-GROUP',
			subtitleDimmed: true,
			statusTags: {},
			watched: true,
			checked: false,
			pinned: true
		}
	]);

	let allChecked = $derived(rows.every((row) => row.checked));
	const updateRow = (row: Row, change: Partial<Row>) =>
		(rows = rows.map((r) => (r === row ? { ...r, ...change } : r)));
	/** As the requests of a series: selecting a pinned row unpins it, a long press or the pin on hover pins */
	const toggleRow = (row: Row) =>
		updateRow(row, row.checked && row.pinned ? { pinned: false } : { checked: !row.checked });
	const pinRow = (row: Row) => updateRow(row, { checked: true, pinned: !row.pinned });

	let volume = $state(0.6);

	const QUALITY_PROFILES: QualityProfileDto[] = [
		{
			id: 'hd',
			name: 'HD 1080p',
			resolutions: [1080, 720],
			prefer: 'resolution',
			codec: 'any',
			acceptsHdr: false,
			maxEpisodeBytes: 4 * GIGABYTE,
			maxMovieBytes: 15 * GIGABYTE,
			minSeeders: 5,
			indexerIds: null,
			rejectedWords: ['cam'],
			waitHours: 6
		},
		{
			id: 'uhd',
			name: '4K HDR',
			resolutions: [2160],
			prefer: 'resolution',
			codec: 'any',
			acceptsHdr: true,
			maxEpisodeBytes: 25 * GIGABYTE,
			maxMovieBytes: null,
			minSeeders: 5,
			indexerIds: null,
			rejectedWords: [],
			waitHours: 0
		}
	];
	const release = (title: string, size: number, seeders: number, selectedBy?: string) => ({
		id: title,
		title,
		indexer: 'Indexer',
		size: size * GIGABYTE,
		seeders,
		peers: seeders + 12,
		infoHash: title,
		seasons: [1],
		episodes: [3],
		isHdr: false,
		verdicts: QUALITY_PROFILES.map((qualityProfile) => ({
			qualityProfileId: qualityProfile.id,
			accepted: qualityProfile.id === 'hd',
			selected: qualityProfile.id === selectedBy
		}))
	});
	const SOURCE_RELEASES: ReleaseDto[] = [
		release('Some.Show.S01E03.1080p.WEB.h264-GROUP', 1.9, 410, 'hd'),
		release('Some.Show.S01E03.720p.WEB.h264-GROUP', 0.9, 240),
		release('Some.Show.S01E03.1080p.WEB.H265-OTHER', 0.7, 150)
	];
	const SOURCE_FILE: MediaFileDto = {
		id: 'file',
		fileName: 'Some Show - S01E03 - 0a1b2c3d.mkv',
		size: 1.9 * GIGABYTE,
		season: 1,
		episodes: [3],
		managed: true,
		infoHash: '0a1b2c3d'
	};
	/** What is selected in the source list: a torrent, the first quality profile with what it selected, or nothing */
	let sourceSelection: 'torrent' | 'quality-profile' | undefined = $state('quality-profile');

	function openSelectDialog() {
		createModal(SelectDialog, {
			title: 'Select dialog',
			subtitle: 'Pick an option. It is shown in the select fields and groups.',
			options: SELECT_OPTIONS.map((option) => option.label),
			selectedOption: SELECT_OPTIONS.find((option) => option.value === selected)?.label,
			handleSelectOption: (label: string) =>
				(selected = SELECT_OPTIONS.find((option) => option.label === label)?.value ?? selected)
		});
	}
</script>

<FloatingHeader visible={$topVisible} class="px-32">
	<h1 class="h2">UI</h1>
	<p class="text-secondary-300 font-medium">
		The colors of tailwind.config.js and the components of the app.
	</p>
</FloatingHeader>

<Container
	focusOnMount
	class="h-screen overflow-y-auto overflow-x-hidden scrollbar-hide pt-16 pb-32 px-32 space-y-16"
	style="backface-visibility: hidden"
>
	<div class="divider-lg pb-4 space-y-2" use:registerScroll>
		<h1 class="h1">UI</h1>
		<p class="body">The colors of tailwind.config.js and the components of the app.</p>
	</div>

	<section class="space-y-8">
		<h2 class="h2">Colors</h2>
		{#each COLORS as family (family.name)}
			<div>
				<h3 class="h4 mb-4">{family.name}</h3>
				<Container direction="horizontal" class="flex space-x-2" onEnter={scroll}>
					{#each family.swatches as swatch (swatch.background)}
						<ColorSwatch {...swatch} />
					{/each}
				</Container>
			</div>
		{/each}
	</section>

	<section class="space-y-4">
		<h2 class="h2">Typography</h2>
		<div class="h1">h1 The quick brown fox</div>
		<div class="h2">h2 The quick brown fox</div>
		<div class="h3">h3 The quick brown fox</div>
		<div class="h4">h4 The quick brown fox</div>
		<div class="h5">h5 The quick brown fox</div>
		<div class="body">body The quick brown fox jumps over the lazy dog.</div>
		<div class="h-ghost">h-ghost Nothing here yet</div>
		<div class="error">error Could not load the thing</div>
	</section>

	<section class="space-y-8">
		<h2 class="h2">Dividers</h2>
		<div class="divider"></div>
		<div class="divider-lg"></div>
		<div class="flex h-16 space-x-8">
			<div class="divider-vertical"></div>
			<div class="body">divider, divider-lg and divider-vertical</div>
		</div>
	</section>

	<section class="space-y-8">
		<h2 class="h2">Buttons</h2>
		<Container direction="horizontal" class="flex items-center space-x-4" onEnter={scroll}>
			<Button>Primary</Button>
			<Button type="secondary">Secondary</Button>
			<Button type="primary-dark">Primary dark</Button>
			<Button disabled>Disabled</Button>
			<Button icon={Plus}>Icon</Button>
			<Button icon={ArrowRight} iconPosition="after">Icon after</Button>
		</Container>
		<Container direction="horizontal" class="flex items-center space-x-4" onEnter={scroll}>
			<Button action={wait}>Async action</Button>
			<Button
				confirmDanger
				icon={Trash}
				onClickOrSelect={() => createInfoNotification('Confirmed', 'Selected twice')}
			>
				Confirm danger
			</Button>
			<Button secondaryAction={() => createInfoNotification('Secondary action')}>
				Secondary action
			</Button>
			<IconButton onClickOrSelect={() => createInfoNotification('Icon button')}>
				<Heart size={24} />
			</IconButton>
			<IconToggle icon={Bookmark} onClickOrSelect={() => createInfoNotification('Icon toggle')} />
			<IconToggle
				type="primary-dark"
				icon={Bookmark}
				onClickOrSelect={() => createInfoNotification('Icon toggle', 'Primary dark')}
			/>
			<PlayButton onclick={() => createInfoNotification('Play button', 'Mouse only')} />
		</Container>
		<!-- The volume control grows to the left, so it is shown as in the player: at the right end of a row -->
		<Container
			direction="horizontal"
			class="flex items-center justify-between max-w-md"
			onEnter={scroll}
		>
			<span class="text-secondary-300 font-medium">Video player controls</span>
			<div class="flex space-x-2">
				<VolumeControl
					{volume}
					onVolumeChange={(value) => (volume = value)}
					onToggleMute={() => (volume = volume ? 0 : 0.6)}
				/>
				<IconButton onClickOrSelect={() => createInfoNotification('Icon button')}>
					<EnterFullScreen size={24} />
				</IconButton>
			</div>
		</Container>
		<Container direction="horizontal" class="flex items-center space-x-4" onEnter={scroll}>
			<Button size="sm">Small</Button>
			<Button size="sm" type="secondary">Small secondary</Button>
			<Button size="sm" type="primary-dark">Small primary dark</Button>
			<Button size="sm" icon={Plus}>Small icon</Button>
			<Button size="sm" secondaryAction={() => createInfoNotification('Secondary action')}>
				Small secondary action
			</Button>
		</Container>
	</section>

	<section class="space-y-8">
		<h2 class="h2">Fields</h2>
		<Container direction="horizontal" class="flex space-x-4" onEnter={scroll}>
			<SelectField
				class="flex-1"
				value={SELECT_OPTIONS.find((option) => option.value === selected)?.label ?? ''}
				onClickOrSelect={openSelectDialog}
			>
				Select field
				{#snippet icon({ size, iconClass })}
					<ChevronDown {size} class={iconClass} />
				{/snippet}
			</SelectField>
			<SelectField
				class="flex-1"
				type="primary-dark"
				value={SELECT_OPTIONS.find((option) => option.value === selected)?.label ?? ''}
				onClickOrSelect={openSelectDialog}
			>
				Select field, primary dark
			</SelectField>
			<SelectField
				class="flex-1"
				type="transparent"
				value={SELECT_OPTIONS.find((option) => option.value === selected)?.label ?? ''}
				onClickOrSelect={openSelectDialog}
			>
				Select field, transparent
				{#snippet icon({ size, iconClass })}
					<ChevronDown {size} class={iconClass} />
				{/snippet}
			</SelectField>
			<SelectField class="flex-1" value="Disabled" disabled>Select field, disabled</SelectField>
		</Container>
		<Container direction="horizontal" class="flex space-x-4" onEnter={scroll}>
			<TextField
				class="flex-1"
				value={text}
				placeholder="Type something"
				onChange={(e) => (text = e)}
			>
				Text field
			</TextField>
			<TextField class="flex-1" value="Valid" isValid={true}>Valid</TextField>
			<TextField class="flex-1" value="Invalid" isValid={false} type="password">
				Invalid, password
			</TextField>
			<TextField class="flex-1" placeholder="Type something" variant="primary-dark">
				Primary dark
			</TextField>
		</Container>
		<Container direction="horizontal" class="flex space-x-8" onEnter={scroll}>
			<Container class="flex-1">
				<div class="flex items-center justify-between text-lg font-medium text-secondary-100 py-2">
					<span class="mr-2">Toggle</span>
					<Toggle checked={toggled} onChange={(e) => (toggled = e)} />
				</div>
				<div class="flex items-center justify-between text-lg font-medium text-secondary-100 py-2">
					<span class="mr-2">Checkbox</span>
					<Checkbox {checked} onChange={(e) => (checked = e)} />
				</div>
				<Toggle
					label="Toggle with its own label"
					checked={!toggled}
					onChange={(e) => (toggled = !e)}
				/>
			</Container>
			<div class="flex-1">
				<SelectButtonGroup
					name="Select button group"
					options={SELECT_OPTIONS}
					{selected}
					onSelect={(e) => (selected = e)}
				/>
			</div>
			<div class="flex-1">
				<SelectButtonGroup
					name="Primary dark"
					type="primary-dark"
					options={[...SELECT_OPTIONS, { label: 'Disabled', value: 'disabled', disabled: true }]}
					{selected}
					onSelect={(e) => (selected = e)}
				/>
			</div>
			<Container class="flex-1 space-y-4">
				<h3 class="font-semibold text-sm text-secondary-400">Select items</h3>
				{#each SELECT_OPTIONS as option (option.value)}
					<SelectItem
						selected={selectedItem === option.value}
						onClickOrSelect={() => (selectedItem = option.value)}
					>
						{option.label}
					</SelectItem>
				{/each}
			</Container>
		</Container>
	</section>

	<section class="space-y-8">
		<h2 class="h2">Tabs</h2>
		<Container
			direction="horizontal"
			class="flex space-x-8"
			onEnter={scroll}
			onBlur={(selectable) => selectable.setFocusIndex($tab)}
		>
			<TabItem selected={$tab === 0} onSelect={() => tab.set(0)}>First tab</TabItem>
			<TabItem selected={$tab === 1} onSelect={() => tab.set(1)}>Second tab</TabItem>
			<TabItem disabled>Disabled tab</TabItem>
		</Container>
		<TabContainer>
			<Tab {...tab.props} tab={0}>
				<Container direction="horizontal" class="flex space-x-4" onEnter={scroll}>
					<Button>Button of the first tab</Button>
				</Container>
			</Tab>
			<Tab {...tab.props} tab={1}>
				<Container direction="horizontal" class="flex space-x-4" onEnter={scroll}>
					<Button>Button of the second tab</Button>
					<Button type="secondary">Another one</Button>
				</Container>
			</Tab>
		</TabContainer>
		<div class="flex items-center space-x-16">
			<QuickNav items={['S1', 'S2', 'S3']} selected={quickNav} onSelect={(e) => (quickNav = e)} />
			<p class="body">Quick navigation: the focus moves between the items, selecting one jumps.</p>
		</div>
		<div class="flex items-center space-x-16">
			<QuickNav
				size="sm"
				class="h-64"
				items={LETTERS}
				selected={quickNavLetter}
				onSelect={(e) => (quickNavLetter = quickNavLetter === e ? -1 : e)}
			/>
			<p class="body">
				Small, as a filter: the highlighted item is the filter that is on, selecting it again turns
				it off. The items scroll when the box is not tall enough for them.
			</p>
		</div>
		<Container direction="horizontal" class="flex space-x-4">
			{#each SELECT_OPTIONS as option (option.value)}
				<Pill selected={pill === option.value} onClickOrSelect={() => (pill = option.value)}>
					{option.label}
				</Pill>
			{/each}
		</Container>
		<div class="bg-primary-800 rounded-2xl p-8 space-y-4">
			<p class="body">Pills, primary dark: on the panel of a dialog.</p>
			<Container direction="horizontal" class="flex space-x-4">
				{#each SELECT_OPTIONS as option (option.value)}
					<Pill
						type="primary-dark"
						selected={pill === option.value}
						onClickOrSelect={() => (pill = option.value)}
					>
						{option.label}
					</Pill>
				{/each}
			</Container>
		</div>
	</section>

	<section class="space-y-8">
		<h2 class="h2">Tags</h2>
		{#each TAG_SIZES as size (size)}
			<div class="flex items-center space-x-4">
				<Tag {size} label="Default" />
				<Tag {size} label="Default" icon={Check} />
				<Tag {size} label="Secondary" icon={Clock} type="secondary" />
				<Tag {size} label="Progress" icon={Download} type="progress" />
				<Tag {size} label="Error" icon={Trash} type="error" />
				<Tag {size} icon={Check} />
				<Tag {size} icon={File} type="secondary" />
				<Tag {size} icon={Download} type="progress" />
				<Tag {size} icon={Trash} type="error" />
			</div>
		{/each}
		<p class="body">
			The status of an episode or a movie: the tag of its request, and the tag of its files, which
			is collapsed next to the first.
		</p>
		{#each TAG_SIZES as size (size)}
			<div class="flex items-center space-x-8">
				{#each rows as row (row.title)}
					<StatusTags {size} tags={row.statusTags} />
				{/each}
			</div>
		{/each}
		<p class="body">Aligned to the right, the tag of the request stays at the edge.</p>
		{#each TAG_SIZES as size (size)}
			<div class="flex items-center space-x-8">
				{#each rows as row (row.title)}
					<StatusTags {size} direction="right" tags={row.statusTags} />
				{/each}
			</div>
		{/each}
	</section>

	<section class="space-y-8">
		<h2 class="h2">Request rows</h2>
		<Container class="space-y-2">
			<RequestRow
				title="Season 1 (7 episodes)"
				subtitle="Season pack: Some.Show.S01.1080p.WEB-DL.x264-GROUP"
				status="12 peers, 3.4 MB/s"
				checked={allChecked}
				partiallyChecked={rows.some((row) => row.checked)}
				onToggle={() =>
					(rows = rows.map((row) => ({ ...row, checked: !allChecked, pinned: false })))}
				onOpen={() => createInfoNotification('Open', 'Season 1')}
				onEnter={scroll}
			/>
			{#each rows as row (row.title)}
				<RequestRow
					{...row}
					onToggle={() => toggleRow(row)}
					onPin={() => pinRow(row)}
					onOpen={() => createInfoNotification('Open', row.title)}
					onEnter={scroll}
				/>
			{/each}
			{#each WAITING_ROWS as row (row.title)}
				<RequestRow
					{...row}
					subtitle="HD 1080p"
					subtitleDimmed
					checked
					onOpen={() => createInfoNotification('Open', row.title)}
					onEnter={scroll}
				/>
			{/each}
			<RequestRow
				title="Upcoming episodes, without a checkbox: Select opens"
				subtitle="HD 1080p · for the episodes TMDB adds after S2E6"
				checkboxHidden
				onOpen={() => createInfoNotification('Open', 'Upcoming episodes')}
				onEnter={scroll}
			/>
			<ListRow
				onSelect={() => (smallChecked = !smallChecked)}
				onclick={() => (smallChecked = !smallChecked)}
				onEnter={scroll}
			>
				{#snippet children({ hasFocus })}
					<div class="flex-1 text-xl font-semibold">A file row: small, toggled by the row</div>
					<RowCheckbox
						size="sm"
						rowToggles
						checked={smallChecked}
						{hasFocus}
						onToggle={() => (smallChecked = !smallChecked)}
					/>
				{/snippet}
			</ListRow>
		</Container>
	</section>

	<section>
		<div class="-mx-32">
			<Carousel header="Cards" scrollClass="px-32" onEnter={scroll}>
				{#each CARDS as card (card.title)}
					<Card
						title={card.title}
						progress={card.progress}
						onEnter={scrollIntoView({ horizontal: 128 })}
						onClickOrSelect={() => createInfoNotification(card.title)}
					/>
				{/each}
				<Card
					title="Badges"
					orientation="portrait"
					badges={[
						{ icon: Download },
						{ label: '8', icon: Video },
						{ label: '6h', icon: Trash, type: 'error' }
					]}
					onEnter={scrollIntoView({ horizontal: 128 })}
					onClickOrSelect={() =>
						createInfoNotification('Badges', 'An icon alone, a count and a warning')}
				/>
				<Card
					title="Portrait"
					orientation="portrait"
					onEnter={scrollIntoView({ horizontal: 128 })}
				/>
				<Card
					title="Actions"
					orientation="portrait"
					onEnter={scrollIntoView({ horizontal: 128 })}
					onLongPress={() =>
						createInfoNotification('Actions', 'A long press, or the dots that show on hover')}
				/>
				<CardPlaceholder index={0} />
				<CardPlaceholder index={1} orientation="portrait" />
				{#each REVIEWS as review (review.id)}
					<ReviewCard {review} onEnter={scrollIntoView({ horizontal: 128 })} />
				{/each}
			</Carousel>
		</div>
	</section>

	<section class="space-y-8">
		<h2 class="h2">Dialogs, sheets and notifications</h2>
		<Container direction="horizontal" class="flex space-x-4" onEnter={scroll}>
			<Button
				onClickOrSelect={() =>
					createModal(ConfirmDialog, {
						header: 'Confirm dialog',
						body: 'Confirm resolves after a moment and closes the dialog.',
						confirm: wait
					})}
			>
				Confirm dialog
			</Button>
			<Button onClickOrSelect={openSelectDialog}>Select dialog</Button>
			<Button
				onClickOrSelect={() =>
					createModal(FolderPickerDialog, {
						title: 'Folder picker',
						disabled: { '/tmp': 'Series folder' },
						onSelect: wait
					})}
			>
				Folder picker
			</Button>
			<Button onClickOrSelect={() => createModal(UiSheet, {})}>Sheet</Button>
			<Button
				onClickOrSelect={() =>
					createInfoNotification('Info notification', 'Goes away in a few seconds.')}
			>
				Info notification
			</Button>
			<Button
				onClickOrSelect={() =>
					createErrorNotification('Error notification', 'Something went wrong.')}
			>
				Error notification
			</Button>
		</Container>
	</section>

	<section class="space-y-8">
		<h2 class="h2">Progress and marquee</h2>
		<div class="space-y-4 max-w-md">
			<ProgressBar progress={0.3} />
			<ProgressBar progress={0.75} />
			<ProgressBar progress={0.8} excess={0.2} />
			<Marquee class="h3 w-64">A title that is too long to fit and scrolls back and forth</Marquee>
		</div>
	</section>

	<section class="space-y-8">
		<h2 class="h2">Storage quota</h2>
		<div class="flex space-x-16">
			<StorageQuota quotaBytes={50 * GIGABYTE} usedBytes={12.5 * GIGABYTE} />
			<StorageQuota quotaBytes={50 * GIGABYTE} usedBytes={49.2 * GIGABYTE} />
			<StorageQuota quotaBytes={50 * GIGABYTE} usedBytes={52.3 * GIGABYTE} />
		</div>
	</section>

	<!-- The background of the request page: a blurred, darkened backdrop under a primary-900/50 overlay -->
	<section class="relative -mx-32 overflow-hidden">
		<div class="absolute inset-0 scale-110">
			<div
				class="absolute inset-0 bg-secondary-900 bg-center bg-cover bg-no-repeat blur-md brightness-[0.2] saturate-50"
				style={`background-image: url('${BACKDROPS[backdrop]}');`}
			></div>
		</div>
		<div class="relative bg-primary-900/50 px-32 py-16 space-y-8">
			<div class="flex justify-between items-start">
				<h2 class="h2">On the request page background</h2>
				<StorageQuota quotaBytes={50 * GIGABYTE} usedBytes={37.5 * GIGABYTE} />
			</div>
			<Container
				direction="horizontal"
				class="flex space-x-8"
				onEnter={scroll}
				onBlur={(selectable) => selectable.setFocusIndex(backdrop)}
			>
				{#each BACKDROPS as url, index (url)}
					<TabItem selected={backdrop === index} onSelect={() => (backdrop = index)}>
						Backdrop {index + 1}
					</TabItem>
				{/each}
			</Container>
			<Container direction="horizontal" class="flex space-x-4" onEnter={scroll}>
				<SelectField
					class="flex-1"
					value={SELECT_OPTIONS.find((option) => option.value === selected)?.label ?? ''}
					onClickOrSelect={openSelectDialog}
				>
					Select field
					{#snippet icon({ size, iconClass })}
						<ChevronDown {size} class={iconClass} />
					{/snippet}
				</SelectField>
				<SelectField
					class="flex-1"
					type="primary-dark"
					value={SELECT_OPTIONS.find((option) => option.value === selected)?.label ?? ''}
					onClickOrSelect={openSelectDialog}
				>
					Select field, primary dark
					{#snippet icon({ size, iconClass })}
						<ChevronDown {size} class={iconClass} />
					{/snippet}
				</SelectField>
				<SelectField
					class="flex-1"
					type="transparent"
					value={SELECT_OPTIONS.find((option) => option.value === selected)?.label ?? ''}
					onClickOrSelect={openSelectDialog}
				>
					Select field, transparent
					{#snippet icon({ size, iconClass })}
						<ChevronDown {size} class={iconClass} />
					{/snippet}
				</SelectField>
				<TextField
					class="flex-1"
					value={text}
					placeholder="Type something"
					onChange={(e) => (text = e)}
				>
					Text field
				</TextField>
			</Container>
			<p class="body">
				The request of a movie: a select field with a checkbox in place of its label and value, and
				the status tags of the request at its edge.
			</p>
			<Container direction="horizontal" class="flex space-x-4" onEnter={scroll}>
				<SelectField
					class="flex-[2]"
					type="transparent"
					onClickOrSelect={() => (requested = !requested)}
				>
					{#snippet content({ hasFocus })}
						<div class="flex items-center">
							<RowCheckbox
								checked={requested}
								{hasFocus}
								rowToggles
								onToggle={() => (requested = !requested)}
							/>
							<div class="ml-4">
								<h1 class="text-secondary-300 font-semibold tracking-wide text-sm">Request</h1>
								<span>{requested ? 'Requested' : 'Not requested'}</span>
							</div>
						</div>
					{/snippet}
					{#snippet icon()}
						<StatusTags
							tags={requested
								? { primary: DOWNLOADING, secondary: ON_DISK }
								: { secondary: ON_DISK }}
							direction="right"
							class="flex-shrink-0 ml-4"
						/>
					{/snippet}
				</SelectField>
				<SelectField
					class="flex-1"
					type="transparent"
					value={SELECT_OPTIONS.find((option) => option.value === selected)?.label ?? ''}
					onClickOrSelect={openSelectDialog}
				>
					Select field, transparent
					{#snippet icon({ size, iconClass })}
						<ChevronDown {size} class={iconClass} />
					{/snippet}
				</SelectField>
			</Container>
			<div class="divider"></div>
			<Container direction="horizontal" class="flex items-center space-x-4" onEnter={scroll}>
				<Button>Primary</Button>
				<Button type="secondary">Secondary</Button>
				<Button type="primary-dark">Primary dark</Button>
				<Button disabled>Disabled</Button>
				<Button size="sm" type="secondary">Small</Button>
				<IconButton onClickOrSelect={() => createInfoNotification('Icon button')}>
					<Heart size={24} />
				</IconButton>
				<IconToggle icon={Bookmark} onClickOrSelect={() => createInfoNotification('Icon toggle')} />
			</Container>
			<Container direction="horizontal" class="flex space-x-8" onEnter={scroll}>
				<div class="flex-1">
					<SelectButtonGroup
						name="Select button group"
						options={SELECT_OPTIONS}
						{selected}
						onSelect={(e) => (selected = e)}
					/>
				</div>
				<div class="flex-1">
					<SelectButtonGroup
						name="Primary dark"
						type="primary-dark"
						options={SELECT_OPTIONS}
						{selected}
						onSelect={(e) => (selected = e)}
					/>
				</div>
				<Container class="flex-1 space-y-4">
					<h3 class="font-semibold text-sm text-secondary-400">Select items</h3>
					{#each SELECT_OPTIONS as option (option.value)}
						<SelectItem
							selected={selectedItem === option.value}
							onClickOrSelect={() => (selectedItem = option.value)}
						>
							{option.label}
						</SelectItem>
					{/each}
				</Container>
			</Container>
			<Container class="space-y-4">
				<RequestRow
					title="Season 1 (7 episodes)"
					subtitle="Season pack: Some.Show.S01.1080p.WEB-DL.x264-GROUP"
					status="12 peers, 3.4 MB/s"
					checked={allChecked}
					partiallyChecked={rows.some((row) => row.checked)}
					onToggle={() =>
						(rows = rows.map((row) => ({ ...row, checked: !allChecked, pinned: false })))}
					onOpen={() => createInfoNotification('Open', 'Season 1')}
					onEnter={scroll}
				/>
				{#each rows as row (row.title)}
					<RequestRow
						{...row}
						onToggle={() => toggleRow(row)}
						onPin={() => pinRow(row)}
						onOpen={() => createInfoNotification('Open', row.title)}
						onEnter={scroll}
					/>
				{/each}
			</Container>
			<div class="divider"></div>
			<p class="body">
				The source list of a season, an episode or a movie: what is selected, what the selected
				quality profile selected, the other quality profiles with what each would select, the files
				on disk, and the torrents with what the quality profile in effect says of each.
			</p>
			<Container>
				<SourceList
					target="episode"
					source={sourceSelection === 'torrent'
						? {
								release: {
									infoHash: 'selected',
									title: 'Some.Show.S01E03.2160p.WEB.H265-GROUP',
									indexer: 'Indexer',
									size: 6.2 * GIGABYTE
								}
							}
						: sourceSelection === 'quality-profile'
							? {
									qualityProfileId: 'hd',
									qualityProfileRelease: {
										release: {
											infoHash: 'Some.Show.S01E03.1080p.WEB.h264-GROUP',
											title: 'Some.Show.S01E03.1080p.WEB.h264-GROUP',
											indexer: 'Indexer',
											size: 1.9 * GIGABYTE
										},
										rejectedInfoHashes: ['Some.Show.S01E03.1080p.WEB.H265-OTHER']
									}
								}
							: undefined}
					files={[SOURCE_FILE]}
					releases={{ data: SOURCE_RELEASES, isPending: false, error: null }}
					qualityProfiles={QUALITY_PROFILES}
					onServer={new Set(['Some.Show.S01E03.720p.WEB.h264-GROUP'])}
					onSelectRelease={(release) => {
						createInfoNotification('Select', release.title);
						sourceSelection = 'torrent';
					}}
					onSelectFile={(file) => createInfoNotification('Select', file.fileName)}
					onSelectQualityProfile={(qualityProfile) => {
						createInfoNotification('Select', qualityProfile.name);
						sourceSelection = 'quality-profile';
					}}
					onRejectRelease={() => createInfoNotification('Try another release')}
					onClear={() => (sourceSelection = undefined)}
				/>
			</Container>
		</div>
	</section>
</Container>
