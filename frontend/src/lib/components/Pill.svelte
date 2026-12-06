<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ContainerProps } from '$lib/components/Container.type';
	import classNames from 'classnames';
	import Container from './Container.svelte';

	interface Props {
		onClickOrSelect?: ContainerProps['onClickOrSelect'];
		onEnter?: ContainerProps['onEnter'];
		selected?: boolean;
		/** The fill of a pill that is not selected: `primary-dark` on the panel of a dialog */
		type?: 'primary' | 'primary-dark';
		children?: Snippet;
		class?: string;
	}

	let {
		selected = false,
		type = 'primary',
		children,
		onClickOrSelect,
		onEnter,
		class: className
	}: Props = $props();
</script>

<Container
	class={classNames(
		'rounded-full px-4 py-1 border-2 cursor-pointer select-none font-semibold text-lg shrink-0',
		selected
			? 'bg-secondary-100 text-secondary-950 border-secondary-100 focus:bg-primary-500 focus:border-primary-500'
			: 'text-secondary-300 border-transparent focus:border-primary-500 hover:border-primary-500',
		{
			'bg-secondary-800': !selected && type === 'primary',
			'bg-primary-900': !selected && type === 'primary-dark'
		},
		className
	)}
	{onClickOrSelect}
	{onEnter}
	focusOnClick
>
	{@render children?.()}
</Container>
