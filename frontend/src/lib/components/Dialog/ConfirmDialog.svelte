<script lang="ts">
	import { _ } from '$lib/i18n';
	import { onDestroy } from 'svelte';
	import Container from '../Container.svelte';
	import Button from '../Button/Button.svelte';
	import Dialog from './Dialog.svelte';
	import { useComponentStack } from '../StackRouter/stack-router.store';

	type ActionFn = (() => Promise<any>) | (() => any);
	const { close } = useComponentStack();

	interface Props {
		header: string;
		body: string;
		confirm: ActionFn;
		/** Also runs when the dialog is closed without a choice, by back or the cross */
		cancel?: ActionFn;
	}

	let { header, body, confirm, cancel = () => {} }: Props = $props();

	let fetching = $state(false);
	let chosen = false;

	onDestroy(() => {
		if (!chosen) cancel();
	});

	function handleAction(actionFn: ActionFn) {
		chosen = true;
		const result = actionFn();
		if (result) {
			fetching = true;
			result.then(() => {
				fetching = false;
				close();
			});
		} else {
			close();
		}
	}
</script>

<Dialog>
	<div class="h3 mb-4">
		{header}
	</div>
	<div class="font-medium text-secondary-300 mb-8">
		{body}
	</div>
	<Container class="flex flex-col space-y-4">
		<Button type="secondary" disabled={fetching} onClickOrSelect={() => handleAction(confirm)}>
			{$_('actions.confirm')}
		</Button>
		<Button type="secondary" disabled={fetching} onClickOrSelect={() => handleAction(cancel)}>
			{$_('actions.cancel')}
		</Button>
	</Container>
</Dialog>
