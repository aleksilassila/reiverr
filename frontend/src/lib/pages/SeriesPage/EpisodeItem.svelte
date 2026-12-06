<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { getEpisodeRequestStatus, type SeriesData } from './episode-status';
	import RequestRow from '$lib/components/RequestRow.svelte';

	interface Props {
		onToggle?: ComponentProps<typeof RequestRow>['onToggle'];
		onPin?: ComponentProps<typeof RequestRow>['onPin'];
		onOpen?: ComponentProps<typeof RequestRow>['onOpen'];
		onEnter?: ComponentProps<typeof RequestRow>['onEnter'];
		seasonNumber: number;
		episodeNumber: number;
		episodeName: string;
		watched?: boolean;
		data?: SeriesData;
	}

	let {
		seasonNumber,
		episodeNumber,
		episodeName,
		watched = false,
		data = {},
		onToggle,
		onPin,
		onOpen,
		onEnter
	}: Props = $props();

	let status = $derived(getEpisodeRequestStatus(data, seasonNumber, episodeNumber, watched));
</script>

<!-- The season pack is dimmed: it was not selected for this episode. So is a quality profile that has selected nothing yet -->
<RequestRow
	subtitle={status.sourceName}
	subtitleDimmed={status.sourceDimmed}
	statusTags={status.tags}
	{watched}
	checked={status.requested}
	pinned={status.pinned || status.pinnedWhenRequested}
	{onToggle}
	{onPin}
	{onOpen}
	{onEnter}
>
	<span class="text-secondary-400">S{seasonNumber}E{episodeNumber}</span>
	{episodeName}
</RequestRow>
