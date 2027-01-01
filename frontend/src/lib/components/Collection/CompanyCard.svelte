<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { TMDB_IMAGES_ORIGINAL } from '$lib/constants';
	import { usePageQuery } from '$lib/queries/page-query';
	import { tmdbQueries } from '$lib/queries/tmdb.queries';
	import classNames from 'classnames';
	import Card from '../Card/Card.svelte';
	import { navigate } from '../StackRouter/stack-router.store';
	import type { Company } from './collections';

	interface Props {
		onEnter?: ComponentProps<typeof Card>['onEnter'];
		company: Company;
	}

	let { company, onEnter }: Props = $props();

	const details = usePageQuery(() => tmdbQueries.company(company.id));
	let logoPath = $derived(details.data?.logo_path);
	let backdropUrl = $derived(logoPath ? `${TMDB_IMAGES_ORIGINAL}${logoPath}` : undefined);
</script>

<Card
	orientation="landscape"
	class="bg-primary-800"
	href={`/company/${company.route}`}
	onClickOrSelect={() => navigate(`/company/${company.route}`)}
	title={company.name}
	{onEnter}
>
	{#if backdropUrl}
		<div
			class={classNames('absolute inset-10 transition-colors m-6')}
			style={`background-image: url('${backdropUrl}'); filter: grayscale(1) invert(1); background-size: contain; background-position: center; background-repeat: no-repeat;`}
		></div>
	{:else}
		<h1 class="text-center flex-1 h2 bg-primary-800 flex items-center justify-center">
			{company.name}
		</h1>
	{/if}
</Card>
