import { getPublicReiverrApi, getReiverrApi } from '$lib/apis/reiverr/reiverr-api';
import { AxiosError } from 'axios';
import { oidcErrorMessage, oidcRedirect } from '../oidc-redirect';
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

	// Back from the OpenID Connect provider, on the server that serves the app, whose
	// cookie of the sign-in goes with the exchange
	const oidcSignIn: Promise<string | undefined> = oidcRedirect.code
		? getPublicReiverrApi(window.location.origin)
				.auth.exchangeOidcCode({ code: oidcRedirect.code })
				.then(
					(res) => {
						putSession(
							{
								id: res.data.user.id,
								baseUrl: window.location.origin,
								token: res.data.accessToken
							},
							true
						);
						return undefined;
					},
					() => 'expired'
				)
		: Promise.resolve(oidcRedirect.error);
	let oidcErrorTaken = false;

	/** The message of what failed of the sign-in through the provider, once */
	async function takeOidcError() {
		const code = await oidcSignIn;
		if (!code || oidcErrorTaken) return undefined;
		oidcErrorTaken = true;
		return oidcErrorMessage(code);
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
		removeSessions,
		takeOidcError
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

export const getOidcLoginUrl = (baseUrl: string) => `${baseUrl}/api/auth/oidc/login`;

/** Opens the provider's page that links the account to the user of the session */
export const linkOidcAccount = (session: Session) =>
	getReiverrApi(session)
		.auth.linkOidcAccount()
		.then((res) => {
			window.location.href = res.data.url;
		});
