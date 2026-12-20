import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OIDC } from '../consts.js';
import { User } from '../users/user.entity.js';
import { UsersService } from '../users/users.service.js';
import {
  assertSecureUrl,
  basicAuthorization,
  fetchJson,
  IdTokenClaims,
  OidcDiscovery,
  OidcError,
  pkceChallenge,
  randomToken,
  SignInState,
  verifyIdToken,
} from './oidc.utils.js';

export const OIDC_COOKIE = 'reiverr_oidc';
const CODE_TTL_MS = 60 * 1000;

/** Sign-in through the OpenID Connect provider: the authorization code flow with PKCE */
@Injectable()
export class OidcService {
  /**
   * The users of the callbacks by the one-time codes they were sent to the
   * app with, until the app exchanges a code for a token with the cookie of
   * the sign-in
   */
  // shortcut: in memory, a restart drops the sign-ins in progress; fine for one process
  private codes = new Map<
    string,
    { userId: string; state: string; expiresAt: number }
  >();

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
  ) {}

  /** The cookie lives under the routes of the sign-in, wherever Reiverr is served */
  static get cookiePath() {
    return `${new URL(OIDC.redirectBaseUrl).pathname.replace(/\/$/, '')}/api/auth/oidc`;
  }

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
    for (const key of [
      'authorization_endpoint',
      'token_endpoint',
      'jwks_uri',
    ] as const) {
      assertSecureUrl(discovery[key], key);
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

  private async readCookie(cookie: string | undefined) {
    const signInState = cookie
      ? await this.jwtService
          .verifyAsync<SignInState>(cookie)
          .catch(() => undefined)
      : undefined;
    if (!signInState?.state) {
      throw new OidcError('expired', 'No valid sign-in cookie');
    }
    return signInState;
  }

  /**
   * Signs in the user of the provider's callback, which has to carry the
   * state of the cookie, and returns the one-time code the app exchanges
   */
  async finishSignIn(
    query: { code?: string; state?: string; error?: string },
    cookie: string | undefined,
  ): Promise<string> {
    if (query.error) {
      throw new OidcError('refused', `The provider refused: ${query.error}`);
    }
    const signInState = await this.readCookie(cookie);
    if (!query.code || query.state !== signInState.state) {
      throw new OidcError('expired', 'The state is not the sign-in');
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
    const user = await this.findOrCreateUser(claims, signInState.linkUserId);

    const now = Date.now();
    for (const [code, entry] of this.codes) {
      if (entry.expiresAt < now) this.codes.delete(code);
    }
    const code = randomToken();
    this.codes.set(code, {
      userId: user.id,
      state: signInState.state,
      expiresAt: now + CODE_TTL_MS,
    });
    return code;
  }

  /** The user of a one-time code, for the browser that holds the cookie of its sign-in only */
  async exchangeCode(code: string, cookie: string | undefined) {
    const entry = this.codes.get(code);
    this.codes.delete(code);
    const signInState = await this.readCookie(cookie);
    if (
      !entry ||
      entry.expiresAt < Date.now() ||
      entry.state !== signInState.state
    ) {
      throw new OidcError('expired', 'The code is not of this sign-in');
    }

    const user = await this.usersService.findOne(entry.userId);
    if (!user) throw new OidcError('expired', 'The user is gone');
    return user;
  }

  private async findOrCreateUser(claims: IdTokenClaims, linkUserId?: string) {
    // Without the claim the provider says nothing of the groups, and the user stays as they are
    const adminChange =
      OIDC.adminGroup && Array.isArray(claims.groups)
        ? { isAdmin: claims.groups.includes(OIDC.adminGroup) }
        : {};
    const owner = await this.usersService.findOneByOidcSubject(claims.sub);

    if (linkUserId) {
      if (owner && owner.id !== linkUserId) {
        throw new OidcError(
          'linked-elsewhere',
          'The account is linked to another user',
        );
      }
      await this.usersService.updateOidcUser(linkUserId, {
        oidcSubject: claims.sub,
        ...adminChange,
      });
      const user = await this.usersService.findOne(linkUserId);
      if (!user) throw new OidcError('expired', 'The user to link is gone');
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
      throw new OidcError('not-linked', 'No user is linked to the account');
    }
    // Not linked by name: whoever can take a name at the provider would get the user of that name
    const name =
      claims.preferred_username || claims.name || claims.email || claims.sub;
    if (await this.usersService.findOneByName(name)) {
      throw new OidcError('name-taken', `A user named ${name} exists`);
    }
    return this.usersService.createOidcUser(
      name,
      claims.sub,
      adminChange.isAdmin ?? false,
    );
  }
}
