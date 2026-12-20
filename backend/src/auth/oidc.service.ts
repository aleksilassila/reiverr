import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OIDC } from '../consts.js';
import { User } from '../users/user.entity.js';
import { UsersService } from '../users/users.service.js';
import {
  basicAuthorization,
  IdTokenClaims,
  OidcDiscovery,
  OidcError,
  pkceChallenge,
  randomToken,
  SignInState,
  verifyIdToken,
} from './oidc.utils.js';

export const OIDC_COOKIE = 'reiverr_oidc';
export const OIDC_COOKIE_PATH = '/api/auth/oidc';

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(
      `${init?.method ?? 'GET'} ${url}: ${response.status} ${await response.text()}`,
    );
  }
  return response.json() as Promise<T>;
}

/** Sign-in through the OpenID Connect provider: the authorization code flow with PKCE */
@Injectable()
export class OidcService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
  ) {}

  private get callbackUrl() {
    return `${OIDC.redirectBaseUrl}/api/auth/oidc/callback`;
  }

  // shortcut: fetched for every sign-in, cache it if sign-ins become frequent
  private async discover() {
    const discovery = await fetchJson<OidcDiscovery>(
      `${OIDC.issuerUrl}/.well-known/openid-configuration`,
    );
    if (discovery.issuer?.replace(/\/$/, '') !== OIDC.issuerUrl) {
      throw new Error(
        `The provider's issuer ${discovery.issuer} is not OIDC_ISSUER_URL`,
      );
    }
    return discovery;
  }

  /** Where the browser signs in, and the signed state of the sign-in for the cookie */
  async startSignIn(linkUserId?: string) {
    const discovery = await this.discover();
    const signInState: SignInState = {
      state: randomToken(),
      nonce: randomToken(),
      codeVerifier: randomToken(),
      linkUserId,
    };

    const url = new URL(discovery.authorization_endpoint);
    const params = {
      response_type: 'code',
      client_id: OIDC.clientId,
      redirect_uri: this.callbackUrl,
      scope: `openid profile email${OIDC.adminGroup ? ' groups' : ''}`,
      state: signInState.state,
      nonce: signInState.nonce,
      code_challenge: pkceChallenge(signInState.codeVerifier),
      code_challenge_method: 'S256',
    };
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }

    return {
      url: url.toString(),
      cookie: await this.jwtService.signAsync(signInState, {
        expiresIn: '10m',
      }),
    };
  }

  /** The user of the callback of the provider, which has to carry the state of the cookie */
  async finishSignIn(
    query: { code?: string; state?: string; error?: string },
    cookie: string | undefined,
  ): Promise<User> {
    if (query.error) {
      throw new OidcError(`The provider refused the sign-in: ${query.error}`);
    }
    const signInState = cookie
      ? await this.jwtService
          .verifyAsync<SignInState>(cookie)
          .catch(() => undefined)
      : undefined;
    if (
      !signInState?.state ||
      !query.code ||
      query.state !== signInState.state
    ) {
      throw new OidcError(
        'The sign-in expired or was started in another browser, try again',
      );
    }

    const discovery = await this.discover();
    const tokens = await fetchJson<{ id_token?: string }>(
      discovery.token_endpoint,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          authorization: basicAuthorization(OIDC.clientId, OIDC.clientSecret),
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: query.code,
          redirect_uri: this.callbackUrl,
          code_verifier: signInState.codeVerifier,
        }),
      },
    );
    if (!tokens.id_token) throw new Error('The provider sent no ID token');

    const claims = verifyIdToken(
      tokens.id_token,
      await fetchJson(discovery.jwks_uri),
      {
        issuer: discovery.issuer,
        clientId: OIDC.clientId,
        nonce: signInState.nonce,
      },
    );

    return this.findOrCreateUser(claims, signInState.linkUserId);
  }

  private async findOrCreateUser(claims: IdTokenClaims, linkUserId?: string) {
    const adminChange = OIDC.adminGroup
      ? {
          isAdmin:
            Array.isArray(claims.groups) &&
            claims.groups.includes(OIDC.adminGroup),
        }
      : {};
    const owner = await this.usersService.findOneByOidcSubject(claims.sub);

    if (linkUserId) {
      if (owner && owner.id !== linkUserId) {
        throw new OidcError(
          `This ${OIDC.providerName} account is linked to another user`,
        );
      }
      await this.usersService.updateOidcUser(linkUserId, {
        oidcSubject: claims.sub,
        ...adminChange,
      });
      const user = await this.usersService.findOne(linkUserId);
      if (!user) throw new OidcError('The user to link is gone');
      return user;
    }

    if (owner) {
      if (
        adminChange.isAdmin !== undefined &&
        adminChange.isAdmin !== owner.isAdmin
      ) {
        await this.usersService.updateOidcUser(owner.id, adminChange);
      }
      return this.usersService.findOne(owner.id);
    }

    if (!OIDC.autoCreateUsers) {
      throw new OidcError(
        `No user is linked to this ${OIDC.providerName} account: sign in with a password and link it in the settings`,
      );
    }
    // Not linked by name: whoever can take a name at the provider would get the user of that name
    const name =
      claims.preferred_username || claims.name || claims.email || claims.sub;
    if (await this.usersService.findOneByName(name)) {
      throw new OidcError(
        `A user named ${name} exists already: sign in as them and link the account in the settings`,
      );
    }
    return this.usersService.createOidcUser(
      name,
      claims.sub,
      adminChange.isAdmin ?? false,
    );
  }
}
