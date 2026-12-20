import { MikroORM } from '@mikro-orm/core';
import { MIKRO_ORM_MODULE_OPTIONS } from '@mikro-orm/nestjs';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import request from 'supertest';

/** A provider that issues a code for whatever the test signs in as */
class FakeProvider {
  server: Server;
  issuer: string;
  keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  codes = new Map<
    string,
    { challenge: string; claims: Record<string, unknown> }
  >();

  async start() {
    this.server = createServer((req, res) => {
      const json = (status: number, body: object) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.url === '/.well-known/openid-configuration') {
        return json(200, {
          issuer: this.issuer,
          authorization_endpoint: `${this.issuer}/authorize`,
          token_endpoint: `${this.issuer}/token`,
          jwks_uri: `${this.issuer}/jwks`,
        });
      }
      if (req.url === '/jwks') {
        return json(200, {
          keys: [
            { ...this.keys.publicKey.export({ format: 'jwk' }), kid: 'k' },
          ],
        });
      }
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        const form = new URLSearchParams(body);
        const code = this.codes.get(form.get('code'));
        const verifier = form.get('code_verifier') ?? '';
        const challenge = createHash('sha256')
          .update(verifier)
          .digest('base64url');
        if (
          req.headers.authorization !==
            `Basic ${Buffer.from('reiverr:secret').toString('base64')}` ||
          !code ||
          code.challenge !== challenge
        ) {
          return json(400, { error: 'invalid_grant' });
        }
        this.codes.delete(form.get('code'));
        json(200, {
          id_token: new JwtService().sign(code.claims, {
            privateKey: this.keys.privateKey
              .export({ type: 'pkcs8', format: 'pem' })
              .toString(),
            algorithm: 'RS256',
            keyid: 'k',
            issuer: this.issuer,
            audience: 'reiverr',
            expiresIn: 60,
          }),
        });
      });
    });
    await new Promise<void>((resolve) => this.server.listen(0, resolve));
    this.issuer = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
}

const provider = new FakeProvider();
await provider.start();
process.env.OIDC_ISSUER_URL = provider.issuer;
process.env.OIDC_CLIENT_ID = 'reiverr';
process.env.OIDC_CLIENT_SECRET = 'secret';
process.env.OIDC_REDIRECT_BASE_URL = 'https://reiverr.example.com';
process.env.OIDC_PROVIDER_NAME = 'Test SSO';
process.env.OIDC_AUTO_CREATE_USERS = 'true';
process.env.OIDC_ADMIN_GROUP = 'admins';
// Imported after the environment is set, as the constants are read at import
const { AppModule } = await import('../src/app.module.js');
const { default: mikroOrmConfig } = await import('../src/mikro-orm.config.js');

describe('OpenID Connect sign-in (e2e)', () => {
  let app: INestApplication;

  const fragmentOf = (res: request.Response) => {
    const location = res.headers.location as string;
    expect(location.startsWith('https://reiverr.example.com/#')).toBe(true);
    return new URLSearchParams(location.split('#')[1]);
  };

  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0]
      .split(';')[0]
      .split('=')[1];

  /**
   * Starts a sign-in (or the link of the session of the token), signs in at
   * the provider with the claims and comes back to the callback
   */
  async function authorize(
    claims: Record<string, unknown>,
    options: {
      token?: string;
      tamper?: (callback: URLSearchParams, cookie: string) => string;
    } = {},
  ) {
    let url: string;
    let cookie: string;
    if (options.token) {
      const started = await request(app.getHttpServer())
        .post('/auth/oidc/link')
        .set('Authorization', `Bearer ${options.token}`)
        .expect(200);
      url = started.body.url;
      cookie = cookieOf(started);
    } else {
      const started = await request(app.getHttpServer())
        .get('/auth/oidc/login')
        .expect(302);
      url = started.headers.location;
      cookie = cookieOf(started);
      expect(started.headers['set-cookie'][0]).toMatch(
        /Path=\/api\/auth\/oidc;.*HttpOnly.*Secure.*SameSite=Lax/,
      );
    }

    const authorizeUrl = new URL(url);
    expect(authorizeUrl.origin + authorizeUrl.pathname).toBe(
      `${provider.issuer}/authorize`,
    );
    expect(authorizeUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorizeUrl.searchParams.get('redirect_uri')).toBe(
      'https://reiverr.example.com/api/auth/oidc/callback',
    );

    const code = Math.random().toString(36).slice(2);
    provider.codes.set(code, {
      challenge: authorizeUrl.searchParams.get('code_challenge'),
      claims: { nonce: authorizeUrl.searchParams.get('nonce'), ...claims },
    });
    const callback = new URLSearchParams({
      code,
      state: authorizeUrl.searchParams.get('state'),
    });
    const sentCookie = options.tamper?.(callback, cookie) ?? cookie;

    const fragment = fragmentOf(
      await request(app.getHttpServer())
        .get(`/auth/oidc/callback?${callback}`)
        .set('Cookie', `reiverr_oidc=${sentCookie}`)
        .expect(302),
    );
    expect(fragment.get('reiverr_oidc_token')).toBeNull();
    return { fragment, cookie };
  }

  const exchange = (code: string, cookie: string) =>
    request(app.getHttpServer())
      .post('/auth/oidc/token')
      .set('Cookie', `reiverr_oidc=${cookie}`)
      .send({ code });

  /** Signs in through the provider as the app does: the callback, then the exchange of its code */
  async function signIn(
    claims: Record<string, unknown>,
    options: { token?: string } = {},
  ) {
    const { fragment, cookie } = await authorize(claims, options);
    expect(fragment.get('reiverr_oidc_error')).toBeNull();
    const res = await exchange(
      fragment.get('reiverr_oidc_code'),
      cookie,
    ).expect(200);
    return { id: res.body.user.id, token: res.body.accessToken };
  }

  const getUser = (signedIn: { id: string; token: string }) =>
    request(app.getHttpServer())
      .get(`/users/${signedIn.id}`)
      .set('Authorization', `Bearer ${signedIn.token}`)
      .expect(200)
      .then((res) => res.body);

  beforeEach(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MIKRO_ORM_MODULE_OPTIONS)
      .useValue({ ...mikroOrmConfig, dbName: ':memory:' })
      .compile();

    app = moduleFixture.createNestApplication();
    await app.get(MikroORM).migrator.up();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(() => {
    provider.server.close();
  });

  it('names the provider', async () => {
    const res = await request(app.getHttpServer()).get('/auth/oidc');
    expect(res.body).toEqual({ name: 'Test SSO' });
  });

  it('creates a user of the subject, and signs it in again by the subject', async () => {
    const first = await signIn({
      sub: 'subject-1',
      preferred_username: 'alice',
      groups: ['admins'],
    });
    const alice = await getUser(first);
    expect(alice).toMatchObject({ name: 'alice', isAdmin: true });
    expect(alice.oidcSubject).toBeUndefined();

    // Without the groups claim the user stays an admin
    const withoutGroups = await signIn({ sub: 'subject-1' });
    expect(await getUser(withoutGroups)).toMatchObject({ isAdmin: true });

    // Renamed at the provider and out of the admin group: the same user, no longer an admin
    const second = await signIn({
      sub: 'subject-1',
      preferred_username: 'al',
      groups: [],
    });
    expect(second.id).toBe(alice.id);
    expect(await getUser(second)).toMatchObject({
      name: 'alice',
      isAdmin: false,
    });
  });

  it('gives the token for a code to the browser of the sign-in only, once', async () => {
    const { fragment, cookie } = await authorize({ sub: 'subject-4' });
    const code = fragment.get('reiverr_oidc_code');

    // Another browser: its own sign-in cookie, or none
    const other = await authorize({ sub: 'attacker' });
    await exchange(code, other.cookie).expect(401);
    // The code is spent by the try
    await exchange(code, cookie).expect(401);

    const again = await authorize({ sub: 'subject-4' });
    await request(app.getHttpServer())
      .post('/auth/oidc/token')
      .send({ code: again.fragment.get('reiverr_oidc_code') })
      .expect(401);
  });

  it('does not take over a user of the same name', async () => {
    await request(app.getHttpServer())
      .post('/auth')
      .send({ name: 'admin', password: 'admin' })
      .expect(200);

    const { fragment } = await authorize({
      sub: 'subject-2',
      preferred_username: 'admin',
    });
    expect(fragment.get('reiverr_oidc_code')).toBeNull();
    expect(fragment.get('reiverr_oidc_error')).toBe('name-taken');
  });

  it('links the account to the signed-in user', async () => {
    const admin = await request(app.getHttpServer())
      .post('/auth')
      .send({ name: 'admin', password: 'admin' })
      .expect(200);

    await request(app.getHttpServer()).post('/auth/oidc/link').expect(401);

    const linked = await signIn(
      { sub: 'subject-3', groups: ['admins'] },
      { token: admin.body.accessToken },
    );
    expect(linked.id).toBe(admin.body.user.id);

    const again = await signIn({ sub: 'subject-3', groups: ['admins'] });
    expect(again.id).toBe(admin.body.user.id);
  });

  it('refuses a callback without the state of the sign-in', async () => {
    const wrongState = await authorize(
      { sub: 's' },
      {
        tamper: (callback) => {
          callback.set('state', 'other');
          return undefined;
        },
      },
    );
    expect(wrongState.fragment.get('reiverr_oidc_error')).toBe('expired');

    const noCookie = await authorize({ sub: 's' }, { tamper: () => 'garbage' });
    expect(noCookie.fragment.get('reiverr_oidc_error')).toBe('expired');

    const wrongNonce = await authorize({ sub: 's', nonce: 'other' });
    expect(wrongNonce.fragment.get('reiverr_oidc_error')).toBe('failed');
    expect(wrongNonce.fragment.get('reiverr_oidc_code')).toBeNull();
  });
});
