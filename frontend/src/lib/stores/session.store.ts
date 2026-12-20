import { getPublicReiverrApi } from '$lib/apis/reiverr/reiverr-api';
import { AxiosError } from 'axios';
import { oidcRedirect } from '../oidc-redirect';
import { createLocalStorageStore } from './localstorage.store';

export interface Session {
	id: string;
	baseUrl: string;
	token: string;
}

function useSessions() {
	const sessions = createLocalStorageStore<{ sessions: Session[]; activeSession?: Session }>(
		'sessions',
		{
			sessions: []
		}
	);

	function putSession(session: Session, activate: boolean) {
		sessions.update((s) => {
			const sessions = s.sessions.filter((s) => s.id !== session.id).concat(session);
			return {
				sessions,
				activeSession: activate ? session : s.activeSession
			};
		});
	}

	// Back from the OpenID Connect provider, on the server that serves the app
	if (oidcRedirect.token && oidcRedirect.userId) {
		putSession(
			{ id: oidcRedirect.userId, baseUrl: window.location.origin, token: oidcRedirect.token },
			true
		);
	}

	function setActiveSession(session?: Session) {
		sessions.update((s) => ({ ...s, activeSession: session }));
	}

	async function addSession(baseUrl: string, name: string, password: string, activate = true) {
		const res = await getPublicReiverrApi(baseUrl)
			.auth.signIn({ name, password })
			.catch((e: AxiosError) => {
				if (e.response?.status && e.response?.status >= 500) throw new Error('Server error');
				else if (e.response?.status && e.response?.status >= 400)
					throw new Error('Invalid credentials');
				else throw new Error('Could not connect to the server');
			});

		const session = {
			id: res.data.user.id,
			baseUrl,
			token: res.data.accessToken
		};

		putSession(session, activate);

		return res;
	}

	function removeSession(_session?: Session) {
		sessions.update((s) => {
			const session = _session || s.activeSession;
			const sessions = s.sessions.filter((s) => s.id !== session?.id);
			return {
				sessions,
				activeSession: s.activeSession?.id === session?.id ? undefined : s.activeSession
			};
		});
	}

	function removeSessions() {
		sessions.set({ sessions: [] });
	}

	return {
		subscribe: sessions.subscribe,
		setActiveSession,
		addSession,
		removeSession,
		removeSessions
	};
}

export const sessions = useSessions();

/** The name of the server's OpenID Connect provider, null when it has none */
export const getOidcProviderName = (baseUrl: string) =>
	getPublicReiverrApi(baseUrl)
		.auth.getOidcProvider()
		.then(
			(res) => res.data.name,
			() => null
		);

/** Where the browser goes to sign in through the provider, or with a session to link the account to its user */
export const getOidcLoginUrl = (baseUrl: string, linkTo?: Session) =>
	`${baseUrl}/api/auth/oidc/login` +
	(linkTo ? `?link=true&reiverr_token=${encodeURIComponent(linkTo.token)}` : '');
