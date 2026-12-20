<script lang="ts">
	import SelectDialog from '$lib/components/Dialog/SelectDialog.svelte';
	import { _, LANGUAGES } from '$lib/i18n';
	import { invalidate } from '$lib/queries/query-client';
	import { tmdbKeys } from '$lib/queries/tmdb.queries';
	import Container from '$components/Container.svelte';
	import TabContainer from '$lib/components/Tab/TabContainer.svelte';
	import { clearMetadataCache } from '$lib/queries/metadata.queries';
	import { scrollIntoView } from '$lib/selectable';
	import classNames from 'classnames';
	import { ArrowRight, Exit, Pencil2 } from 'radix-icons-svelte';
	import Button from '../../components/Button/Button.svelte';
	import EditProfileModal from '../../components/Dialog/CreateOrEditProfileModal.svelte';
	import TmdbIntegration from '../../components/Integrations/TmdbIntegration.svelte';
	import TmdbIntegrationConnectDialog from '../../components/Integrations/TmdbIntegrationConnectDialog.svelte';
	import { createModal } from '../../components/Modal/modal.store';
	import SelectField from '../../components/SelectField.svelte';
	import { useTabs } from '../../components/Tab/Tab';
	import Tab from '../../components/Tab/Tab.svelte';
	import TabSelect from '../../components/Tab/TabSelect.svelte';
	import Toggle from '../../components/Toggle.svelte';
	import { localSettings } from '../../stores/localstorage.store';
	import { sessions } from '../../stores/session.store';
	import { user } from '../../stores/user.store';
	import Accounts from './Accounts.SettingsPage.svelte';
	import Downloads from './Downloads.SettingsPage.svelte';
	import Library from './Library.SettingsPage.svelte';
	interface Props {
		class?: string;
	}

	let { class: className }: Props = $props();

	const Tabs = { Account: 0, Device: 1, Server: 2 } as const;

	const tab = useTabs(Tabs.Device, { direction: 'vertical', remount: false });

	let lastKeyCode = $state(0);
	let lastKey = $state('');
	const tizenMediaKey = '';

	function handleLogOut() {
		sessions.removeSession();
	}

	let languageName = $derived(LANGUAGES[$user?.settings.language ?? 'en'] ?? LANGUAGES.en);

	/** The language is the user's, of the interface and of what TMDB returns */
	function selectLanguage() {
		createModal(SelectDialog, {
			title: $_('settings.language'),
			options: Object.values(LANGUAGES),
			selectedOption: languageName,
			handleSelectOption: async (name: string) => {
				const language = Object.keys(LANGUAGES).find((code) => LANGUAGES[code] === name);
				if (!language || language === $user?.settings.language) return;
				await user.updateUser((u) => ({ ...u, settings: { ...u.settings, language } }));
				await invalidate(tmdbKeys.all);
			}
		});
	}

	// onMount(() => {
	// 	if (isTizen()) {
	// 		const myMediaKeyChangeListener = {
	// 			onpressed: function (key: string) {
	// 				console.log('Pressed key: ' + key);
	// 				tizenMediaKey = key;
	// 			}
	// 		};
	//
	// 		// eslint-disable-next-line no-undef
	// 		tizen?.tvinputdevice?.registerKey?.('MediaPlayPause');
	// 		(tizen as any)?.mediakey?.setMediaKeyEventListener?.(myMediaKeyChangeListener);
	// 	}
	// });
</script>

<svelte:window
	onkeydown={(e) => {
		lastKeyCode = e.keyCode;
		lastKey = e.key;
	}}
/>

<Container class="flex flex-col pt-16 h-screen space-y-16 px-32" direction="horizontal">
	<div class="divider-lg pb-4 space-y-2">
		<h1 class="h1">{$_('settings.title')}</h1>
		<p class="body">{$_('settings.description')}</p>
	</div>
	<div class="flex-1 flex mx-auto h-full w-full max-w-7xl items-start space-x-16">
		<Container direction="vertical" class="space-y-4 h3 w-52 lg:w-72 flex flex-col *:flex-1">
			<TabSelect tabValue={Tabs.Account} openTab={tab.openTab}>
				{#snippet children({ hasFocus, isActive })}
					<span
						class={classNames(
							'flex items-center cursor-pointer py-3 px-6 w-full rounded-xl',
							{
								'bg-secondary-800': isActive,
								'text-secondary-400': !isActive,
								'text-secondary-200': isActive && !hasFocus,
								'text-primary-500': hasFocus
							},
							className
						)}
					>
						{$_('settings.account')}
					</span>
				{/snippet}
			</TabSelect>
			<TabSelect tabValue={Tabs.Device} openTab={tab.openTab}>
				{#snippet children({ hasFocus, isActive })}
					<span
						class={classNames(
							'flex items-center cursor-pointer py-3 px-6 w-full rounded-xl',
							{
								'bg-secondary-800': isActive,
								'text-secondary-400': !isActive,
								'text-secondary-200': isActive && !hasFocus,
								'text-primary-500': hasFocus
							},
							className
						)}
					>
						{$_('settings.device')}
					</span>
				{/snippet}
			</TabSelect>
			{#if $user?.isAdmin}
				<TabSelect tabValue={Tabs.Server} openTab={tab.openTab}>
					{#snippet children({ hasFocus, isActive })}
						<span
							class={classNames(
								'flex items-center cursor-pointer py-3 px-6 w-full rounded-xl',
								{
									'bg-secondary-800': isActive,
									'text-secondary-400': !isActive,
									'text-secondary-200': isActive && !hasFocus,
									'text-primary-500': hasFocus
								},
								className
							)}
						>
							{$_('settings.server')}
						</span>
					{/snippet}
				</TabSelect>
			{/if}
		</Container>

		<TabContainer absolute>
			<Tab {...tab.props} tab={Tabs.Account} class="space-y-16 pb-16">
				<Container class="max-w-sm" onEnter={scrollIntoView({ top: 9999 })}>
					<h1 class="h3 mb-8">{$_('settings.myProfile')}</h1>
					<SelectField
						class="mb-4"
						value={$user?.name || ''}
						onClickOrSelect={() => {
							const u = $user;
							if (u)
								createModal(EditProfileModal, {
									user: u
								});
						}}
					>
						{$_('settings.loggedInAs')}
						{#snippet icon({ size, iconClass })}
							<Pencil2 {size} class={classNames(iconClass)} />
						{/snippet}
					</SelectField>
					<SelectField class="mb-4" value={languageName} onClickOrSelect={selectLanguage}>
						{$_('settings.language')}
					</SelectField>
					<Container direction="horizontal" class="flex space-x-4">
						<Button icon={Exit} onClickOrSelect={handleLogOut}>{$_('actions.logOut')}</Button>
					</Container>
				</Container>

				<Container class="max-w-sm" onEnter={scrollIntoView({ vertical: 64 })}>
					<h1 class="h3 mb-8">{$_('settings.tmdbAccount')}</h1>
					<TmdbIntegration>
						{#snippet children({ connected })}
							{#if !connected}
								<div class="flex space-x-4">
									<Button
										icon={ArrowRight}
										iconPosition="after"
										onClickOrSelect={() => createModal(TmdbIntegrationConnectDialog, {})}
									>
										{$_('actions.connect')}
									</Button>
								</div>
							{/if}
						{/snippet}
					</TmdbIntegration>
				</Container>
			</Tab>

			<Tab {...tab.props} tab={Tabs.Device} class="space-y-16 pb-16">
				<Container onEnter={scrollIntoView({ top: 9999 })}>
					<p class="body mb-8">{$_('settings.deviceDescription')}</p>
					<div
						class="flex items-center justify-between text-lg font-medium text-secondary-100 py-2"
					>
						<label class="mr-2">{$_('settings.animateScrolling')}</label>
						<Toggle
							checked={$localSettings.animateScrolling}
							onChange={(e) => localSettings.update((p) => ({ ...p, animateScrolling: e }))}
						/>
					</div>
					<div
						class="flex items-center justify-between text-lg font-medium text-secondary-100 py-2"
					>
						<label class="mr-2">{$_('settings.useCssTransitions')}</label>
						<Toggle
							checked={$localSettings.useCssTransitions}
							onChange={(e) => localSettings.update((p) => ({ ...p, useCssTransitions: e }))}
						/>
					</div>
					<div
						class="flex items-center justify-between text-lg font-medium text-secondary-100 py-2"
					>
						<label class="mr-2">{$_('settings.checkForUpdates')}</label>
						<Toggle
							checked={$localSettings.checkForUpdates}
							onChange={(e) => localSettings.update((p) => ({ ...p, checkForUpdates: e }))}
						/>
					</div>
					<div
						class="flex items-center justify-between text-lg font-medium text-secondary-100 py-2"
					>
						<label class="mr-2">{$_('settings.enableTrailers')}</label>
						<Toggle
							checked={$localSettings.enableTrailers}
							onChange={(e) => localSettings.update((p) => ({ ...p, enableTrailers: e }))}
						/>
					</div>
					<div
						class="flex items-center justify-between text-lg font-medium text-secondary-100 py-2"
					>
						<label class="mr-2">{$_('settings.autoplayTrailers')}</label>
						<Toggle
							checked={$localSettings.autoplayTrailers}
							onChange={(e) => localSettings.update((p) => ({ ...p, autoplayTrailers: e }))}
						/>
					</div>
				</Container>

				<div>
					<h1 class="h3 mb-8">{$_('settings.about')}</h1>
					<div>
						Version: {REIVERR_VERSION}
					</div>
					<div>
						Mode: {import.meta.env.MODE}
					</div>
					<div>
						Platform: {import.meta.env.VITE_PLATFORM ?? 'web'}
					</div>
					<div>
						meta.env: {JSON.stringify(import.meta.env, null, 2)}
					</div>
					User agent: {window?.navigator?.userAgent}
					<div>Last key code: {lastKeyCode}</div>
					<div>Last key: {lastKey}</div>
					{#if tizenMediaKey}
						<div>Tizen media key: {tizenMediaKey}</div>
					{/if}
					<div class="flex flex-col items-start space-y-4 mt-4">
						<Button
							onClickOrSelect={handleLogOut}
							onEnter={scrollIntoView({ vertical: 128 })}
							class="hover:bg-red-500"
						>
							{$_('actions.logOut')}
						</Button>
					</div>
				</div>
			</Tab>

			{#if $user?.isAdmin}
				<Tab {...tab.props} tab={Tabs.Server} class="space-y-16 pb-16">
					<Accounts />

					<Downloads />

					<Library />

					<div>
						<h1 class="h3 mb-8">{$_('settings.metadata')}</h1>
						<Button action={clearMetadataCache} onEnter={scrollIntoView({ vertical: 128 })}>
							{$_('settings.clearTmdbCache')}
						</Button>
					</div>
				</Tab>
			{/if}
		</TabContainer>
	</div>
</Container>
