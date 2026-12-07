<script lang="ts">
	import type { ComponentProps, Snippet } from 'svelte';
	import ListRow from '$lib/components/ListRow.svelte';
	import RowCheckbox from '$lib/components/RowCheckbox.svelte';
	import type { MediaStatusTags } from '$lib/components/status-tags';
	import StatusTags from '$lib/components/StatusTags.svelte';
	import classNames from 'classnames';
	import { ChevronRight, DrawingPin, DrawingPinFilled } from 'radix-icons-svelte';

	interface Props {
		onMounted?: ComponentProps<typeof ListRow>['onMounted'];
		onEnter?: ComponentProps<typeof ListRow>['onEnter'];
		defaultFocus?: boolean;
		onToggle?: () => void;
		/** Makes the row pinnable: a long press, or for the mouse a pin after the title of a checked row */
		onPin?: () => void;
		onOpen?: () => void;
		title?: string;
		subtitle?: string;
		subtitleDimmed?: boolean;
		status?: string;
		isError?: boolean;
		/** Of an episode or a movie, which has no status line */
		statusTags?: MediaStatusTags;
		/** The user has watched the episode or the movie of the row, which dims its title */
		watched?: boolean;
		checked?: boolean;
		partiallyChecked?: boolean;
		/** The request of the row is pinned, or the one that checking the row makes will be */
		pinned?: boolean;
		/**
		 * A row with nothing to toggle: a gap as wide as the checkbox keeps its text aligned with the
		 * rows that have one, and Select opens the row
		 */
		checkboxHidden?: boolean;
		children?: Snippet;
	}

	let {
		title = '',
		subtitle = '',
		subtitleDimmed = false,
		status = '',
		isError = false,
		statusTags = {},
		watched = false,
		checked = false,
		partiallyChecked = false,
		pinned = false,
		checkboxHidden = false,
		children: content,
		onToggle,
		onPin,
		onOpen,
		onMounted,
		onEnter,
		defaultFocus = false
	}: Props = $props();
</script>

<!-- Enter toggles the checkbox, or opens a row without one, and a long press pins; right, or a click outside the checkbox, opens the row -->
<ListRow
	{onMounted}
	{onEnter}
	{defaultFocus}
	onSelect={() => (checkboxHidden ? onOpen?.() : onToggle?.())}
	onLongPress={onPin && (() => onPin())}
	onclick={() => onOpen?.()}
	onNavigate={(e) => {
		if (e.direction === 'right') {
			e.preventNavigation();
			e.stopPropagation();
			onOpen?.();
		}
	}}
>
	{#snippet children({ hasFocus })}
		{#if checkboxHidden}
			<div class="flex-shrink-0 w-8"></div>
		{:else}
			<RowCheckbox {checked} {partiallyChecked} {pinned} {hasFocus} {onToggle} />
		{/if}
		<!-- What a click opens, without the checkbox -->
		<div class="group/open flex-1 min-w-0 flex items-center pl-4">
			<div class="flex-1 min-w-0">
				<div class="flex items-center text-2xl font-semibold">
					<div class={classNames('min-w-0 line-clamp-1', { 'opacity-60': watched })}>
						{#if title}
							{title}
						{:else}
							{@render content?.()}
						{/if}
					</div>
					{#if onPin && checked}
						<!-- The mouse has no long press: a click on the pin is the pin's, not the row's -->
						<div
							class="flex-shrink-0 ml-3 p-1 rounded-lg opacity-0 group-hover:opacity-100 hover:bg-primary-500/20 hover:text-primary-500 transition-colors"
							onclick={(e) => {
								e.stopPropagation();
								onPin();
							}}
							onkeypress={() => {
								/* For a11y */
							}}
						>
							{#if pinned}
								<DrawingPinFilled size={20} />
							{:else}
								<DrawingPin size={20} />
							{/if}
						</div>
					{/if}
				</div>
				{#if subtitle}
					<div
						class={classNames('text-lg font-medium line-clamp-1 mt-1', {
							'text-secondary-400': subtitleDimmed,
							'text-secondary-200': !subtitleDimmed
						})}
					>
						{subtitle}
					</div>
				{/if}
			</div>
			<StatusTags tags={statusTags} direction="right" class="flex-shrink-0 ml-4" />
			{#if status}
				<div
					class={classNames(
						'flex-shrink-0 ml-4 max-w-md line-clamp-1 text-lg font-medium',
						isError ? 'text-red-400' : 'text-secondary-300'
					)}
				>
					{status}
				</div>
			{/if}
			<ChevronRight
				size={24}
				class={classNames(
					'flex-shrink-0 ml-2 group-hover:opacity-100 group-hover/open:text-primary-500',
					{ 'opacity-0': !hasFocus, 'text-primary-500': hasFocus }
				)}
			/>
		</div>
	{/snippet}
</ListRow>
