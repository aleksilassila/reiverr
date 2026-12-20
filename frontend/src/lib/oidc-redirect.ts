// Read before the router replaces the URL, so main.ts imports this module before the app
const params = new URLSearchParams(window.location.hash.slice(1));

/**
 * What the server sent back from a sign-in through the OpenID Connect provider:
 * a one-time code, which only the browser that started the sign-in can exchange
 * for a token, or the code of an error
 */
export const oidcRedirect = {
	code: params.get('reiverr_oidc_code') ?? undefined,
	error: params.get('reiverr_oidc_error') ?? undefined
};

if (oidcRedirect.code || oidcRedirect.error) {
	history.replaceState(history.state, '', window.location.pathname);
}

const errorMessages: Record<string, string> = {
	refused: 'The sign-in was cancelled or refused by the provider.',
	expired: 'The sign-in expired or was started in another browser. Please try again.',
	'not-linked':
		'No user is linked to this account. Sign in with your password and link it in the settings.',
	'name-taken':
		'A user with this name exists already. Sign in as them with a password and link the account in the settings.',
	'linked-elsewhere': 'This account is linked to another user.'
};

export const oidcErrorMessage = (code: string) =>
	errorMessages[code] ?? 'The sign-in failed. The server log has the details.';
