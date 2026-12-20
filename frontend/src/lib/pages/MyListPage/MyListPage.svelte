<script lang="ts">
	import { _ } from '$lib/i18n';
	import Container from '$lib/components/Container.svelte';
	import { useTabs } from '$lib/components/Tab/Tab';
	import Tab from '$lib/components/Tab/Tab.svelte';
	import TabContainer from '$lib/components/Tab/TabContainer.svelte';
	import TabItem from '$lib/components/Tab/TabItem.svelte';
	import { setScrollContext } from '$lib/stores/scroll.store';
	import MyListTab from './MyListTab.svelte';

	const { registrar: scrollRegistrar } = setScrollContext();

	const tab = useTabs(0);
</script>

<Container
	class="pt-16 space-y-8 min-h-screen flex flex-col"
	focusOnMount
	onMounted={(e) => {
		const el = e.getHtmlElement();

		if (el) {
			scrollRegistrar(el);
		}
	}}
>
	<Container
		direction="horizontal"
		class="divider-lg pb-4 mx-32 mb-8 flex space-x-8"
		onBlur={(selectable) => {
			selectable.setFocusIndex($tab);
		}}
	>
		<TabItem class="text-4xl tracking-wider" selected={$tab === 0} onSelect={() => tab.set(0)}>
			{$_('myList.unwatched')}
		</TabItem>
		<TabItem class="text-4xl tracking-wider" selected={$tab === 1} onSelect={() => tab.set(1)}>
			{$_('myList.watched')}
		</TabItem>
	</Container>
	<Container focusOnMount class="contents">
		<TabContainer class="flex-1 flex *:flex-1">
			<Tab class="h-full" tab={0} {...tab.props}>
				<MyListTab status="unwatched" />
			</Tab>
			<Tab class="h-full" tab={1} {...tab.props}>
				<MyListTab status="watched" />
			</Tab>
		</TabContainer>
	</Container>
</Container>
