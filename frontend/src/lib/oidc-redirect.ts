// Read before the router replaces the URL, so main.ts imports this module before the app
const params = new URLSearchParams(window.location.hash.slice(1));

/** What the server sent back from a sign-in through the OpenID Connect provider */
export const oidcRedirect = {
	token: params.get('reiverr_oidc_token') ?? undefined,
	userId: params.get('reiverr_oidc_user') ?? undefined,
	error: params.get('reiverr_oidc_error') ?? undefined
};

if (params.has('reiverr_oidc_token') || params.has('reiverr_oidc_error')) {
	history.replaceState(history.state, '', window.location.pathname);
}

/** The error of the sign-in, once */
export function takeOidcError() {
	const error = oidcRedirect.error;
	oidcRedirect.error = undefined;
	return error;
}
