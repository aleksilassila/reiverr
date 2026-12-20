import { JwtService } from '@nestjs/jwt';
import {
  createHash,
  createPublicKey,
  JsonWebKey,
  randomBytes,
} from 'node:crypto';

export interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

export interface IdTokenClaims {
  sub: string;
  nonce?: string;
  aud?: string | string[];
  azp?: string;
  preferred_username?: string;
  name?: string;
  email?: string;
  groups?: unknown;
}

/** What the sign-in started with, kept in a cookie until the app has its token */
export interface SignInState {
  state: string;
  nonce: string;
  codeVerifier: string;
  /** The user who links the account, for none a sign-in */
  linkUserId?: string;
}

/** The failures the app names to the user, by their code; any other is `failed` */
export type OidcErrorCode =
  'refused' | 'expired' | 'not-linked' | 'name-taken' | 'linked-elsewhere';

export class OidcError extends Error {
  constructor(
    readonly code: OidcErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** The URL, which has to be https unless it is of this machine: tokens and keys pass through it */
export function assertSecureUrl(url: string, name: string) {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'https:' && !LOCAL_HOSTS.includes(hostname)) {
    throw new Error(`${name} is not https: ${url}`);
  }
  return url;
}

export async function fetchJson<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(
      `${init?.method ?? 'GET'} ${url}: ${response.status} ${await response.text()}`,
    );
  }
  return response.json() as Promise<T>;
}

export const randomToken = () => randomBytes(32).toString('base64url');

export const pkceChallenge = (codeVerifier: string) =>
  createHash('sha256').update(codeVerifier).digest('base64url');

export function readCookie(header: string | undefined, name: string) {
  return header
    ?.split(/;\s*/)
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

/** application/x-www-form-urlencoded, as client_secret_basic wants the id and secret */
const formEncode = (value: string) =>
  encodeURIComponent(value).replace(/%20/g, '+');

export const basicAuthorization = (clientId: string, clientSecret: string) =>
  'Basic ' +
  Buffer.from(`${formEncode(clientId)}:${formEncode(clientSecret)}`).toString(
    'base64',
  );

/**
 * The claims of an ID token signed by a key of the provider's JWKS, issued
 * by the issuer to the client for the sign-in of the nonce, and unexpired
 */
export function verifyIdToken(
  idToken: string,
  jwks: { keys: (JsonWebKey & { kid?: string; use?: string })[] },
  expected: { issuer: string; clientId: string; nonce: string },
): IdTokenClaims {
  // Without options: the module's JwtService verifies with JWT_SECRET whatever key it is passed
  const jwtService = new JwtService();
  const decoded = jwtService.decode(idToken, { complete: true });
  if (!decoded?.header) throw new Error('The ID token is not a JWT');

  const { kid } = decoded.header;
  const keys = jwks.keys.filter(
    (key) => (!kid || key.kid === kid) && (key.use ?? 'sig') === 'sig',
  );
  if (keys.length !== 1) {
    throw new Error(`No one signing key in the JWKS for the kid ${kid}`);
  }
  const publicKey = createPublicKey({ key: keys[0], format: 'jwk' })
    .export({ type: 'spki', format: 'pem' })
    .toString();

  const claims = jwtService.verify<IdTokenClaims>(idToken, {
    publicKey,
    algorithms: ['RS256', 'ES256'],
    issuer: expected.issuer,
    audience: expected.clientId,
    clockTolerance: 60,
  });
  if (claims.nonce !== expected.nonce) {
    throw new Error('The nonce of the ID token is not the sign-in');
  }
  const audiences = [claims.aud].flat();
  if (
    (audiences.length > 1 || claims.azp !== undefined) &&
    claims.azp !== expected.clientId
  ) {
    throw new Error('The ID token is authorized for another client');
  }
  if (typeof claims.sub !== 'string' || !claims.sub) {
    throw new Error('The ID token has no subject');
  }

  return claims;
}
