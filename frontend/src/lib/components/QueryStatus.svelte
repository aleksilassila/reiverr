<script lang="ts">
	import { errorMessage } from '$lib/utils';
	import { Reload } from 'radix-icons-svelte';
	import Button from './Button/Button.svelte';
	import Container from './Container.svelte';
	import type { ContainerProps } from './Container.type';
	import Spinner from './Utils/Spinner.svelte';

	interface Props {
		/** The query whose first load or failure is shown; nothing is shown otherwise */
		query: { isLoading: boolean; error: unknown; refetch: () => Promise<unknown> };
		/** The heading of the row the query fills */
		header?: string;
		focusOnMount?: boolean;
		onEnter?: ContainerProps['onEnter'];
		class?: string;
	}

	let { query, header, focusOnMount = false, onEnter, class: className }: Props = $props();
</script>

{#if query.isLoading || query.error}
	<div class={className}>
		{#if header}
			<div class="h3 mb-2">{header}</div>
		{/if}
		{#if query.isLoading}
			<Spinner class="w-10 h-10 my-4 text-secondary-500" />
		{:else}
			<Container direction="horizontal" class="flex items-center space-x-6 my-4" {onEnter}>
				<div class="h-ghost error">{errorMessage(query.error)}</div>
				<Button icon={Reload} action={() => query.refetch()} {focusOnMount}>Retry</Button>
			</Container>
		{/if}
	</div>
{/if}
