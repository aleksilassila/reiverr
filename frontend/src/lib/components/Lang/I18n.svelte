<script lang="ts">
	import { locale } from '$lib/i18n';
	import { user } from '$lib/stores/user.store';

	// The language is a setting of the user, so it follows the active session
	$effect.pre(() => {
		locale.set($user?.settings.language || 'en');
	});
</script>
