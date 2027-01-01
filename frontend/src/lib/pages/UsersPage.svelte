<script lang="ts">
	import Container from '$components/Container.svelte';
	import classNames from 'classnames';
	import { Plus, Reload, Trash } from 'radix-icons-svelte';
	import { getReiverrApi } from '../apis/reiverr/reiverr-api';
	import Button from '../components/Button/Button.svelte';
	import AddUserDialog from '../components/Dialog/AddUserDialog.svelte';
	import Login from '../components/LoginForm.svelte';
	import { createModal } from '../components/Modal/modal.store';
	import ProfileIcon from '../components/ProfileIcon.svelte';
	import { navigate } from '../components/StackRouter/stack-router.store';
	import { profilePictures } from '../profile-pictures';
	import { type Session, sessions } from '../stores/session.store.js';
	import { user as sessionUser } from '../stores/user.store';

	async function getUsers(sessions: Session[]) {
		const results = await Promise.all(
			sessions.map(async (session) =>
				getReiverrApi(session)
					.users.getUser(session.id)
					.then((r) => ({ session, user: r.data, error: undefined }))
					.catch((e) => ({ session, user: undefined, error: e }))
			)
		);
		return {
			users: results.filter((u) => !!u.user),
			// No server answered at all, which is being offline rather than signed out
			unreachable: results.length > 0 && results.every((u) => u.error && !u.error.response)
		};
	}

	function handleSwitchUser({ session, user }: Awaited<typeof users>['users'][number]) {
		sessions.setActiveSession(session);
		navigate('/');
	}
	let users = $derived(getUsers($sessions.sessions));

	// Without an active session the user store has nothing to load, so the check runs here again
	function retry() {
		users = getUsers($sessions.sessions);
		sessionUser.refreshUser();
	}
</script>

<div class="px-32 py-16 h-full flex flex-col items-center justify-center">
	{#await users then { users, unreachable }}
		{#if users.length}
			<h1 class="h1 mb-16">Who is watching?</h1>
			<Container direction="grid" gridCols={4} class="flex space-x-8 mb-16">
				{#each users as item}
					{@const user = item.user}
					<Container onClickOrSelect={() => user && handleSwitchUser(item)}>
						{#snippet children({ hasFocusWithin })}
							<ProfileIcon
								class="mb-4"
								url={user?.profilePicture || profilePictures.keanu}
								onClickOrSelect={() => user && handleSwitchUser(item)}
							/>
							<div class={classNames('text-center h4', { '!text-secondary-100': hasFocusWithin })}>
								{user?.name}
							</div>
						{/snippet}
					</Container>
				{/each}
				<ProfileIcon
					url="profile-pictures/leo.webp"
					onClickOrSelect={() => createModal(AddUserDialog, {})}
					icon={Plus}
				/>
			</Container>
			<Container direction="horizontal" class="flex space-x-4">
				<Button
					onClickOrSelect={() => {
						sessions.removeSessions();
						navigate('/');
					}}
					icon={Trash}
				>
					Remove all Accounts
				</Button>
			</Container>
		{:else}
			<Container class="flex flex-col items-center">
				{#if unreachable}
					<div class="flex items-center mb-6 max-w-lg w-full">
						<div class="flex-1 mr-4">
							<h1 class="h4">Can't reach the server</h1>
							<div class="body">Check your connection, or that the server is running.</div>
						</div>
						<Button onClickOrSelect={retry} icon={Reload}>Retry</Button>
					</div>
				{/if}
				<div class="bg-primary-800 rounded-2xl p-10 shadow-xl max-w-lg">
					<Login />
				</div>
			</Container>
		{/if}
	{/await}
</div>
