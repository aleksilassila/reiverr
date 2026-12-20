import { JwtService } from '@nestjs/jwt';
import { generateKeyPairSync } from 'node:crypto';
import {
  basicAuthorization,
  pkceChallenge,
  readCookie,
  verifyIdToken,
} from './oidc.utils.js';

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });

const jwks = {
  keys: [
    { ...rsa.publicKey.export({ format: 'jwk' }), kid: 'rsa', use: 'sig' },
    { ...ec.publicKey.export({ format: 'jwk' }), kid: 'ec' },
  ],
};
const expected = {
  issuer: 'https://id.example.com',
  clientId: 'reiverr',
  nonce: 'nonce',
};
const claims = { sub: 'subject', nonce: 'nonce' };

function sign(
  payload: object,
  {
    key = rsa.privateKey,
    algorithm = 'RS256' as const,
    keyid = 'rsa',
    issuer = expected.issuer,
    audience = expected.clientId,
    expiresIn = 60,
  }: {
    key?: typeof rsa.privateKey;
    algorithm?: 'RS256' | 'ES256' | 'HS256';
    keyid?: string;
    issuer?: string;
    audience?: string;
    expiresIn?: number;
  } = {},
) {
  return new JwtService().sign(payload, {
    privateKey: key.export({ type: 'pkcs8', format: 'pem' }).toString(),
    algorithm,
    keyid,
    issuer,
    audience,
    expiresIn,
  });
}

describe('verifyIdToken', () => {
  it('accepts a token of the provider for the client and the nonce', () => {
    expect(verifyIdToken(sign(claims), jwks, expected).sub).toBe('subject');
    expect(
      verifyIdToken(
        sign(claims, { key: ec.privateKey, algorithm: 'ES256', keyid: 'ec' }),
        jwks,
        expected,
      ).sub,
    ).toBe('subject');
  });

  it('refuses a token signed by another key', () => {
    expect(() =>
      verifyIdToken(sign(claims, { key: other.privateKey }), jwks, expected),
    ).toThrow();
    expect(() =>
      verifyIdToken(sign(claims, { keyid: 'unknown' }), jwks, expected),
    ).toThrow();
  });

  it('refuses a token of another issuer, client or sign-in', () => {
    expect(() =>
      verifyIdToken(sign(claims, { issuer: 'https://evil' }), jwks, expected),
    ).toThrow();
    expect(() =>
      verifyIdToken(sign(claims, { audience: 'other' }), jwks, expected),
    ).toThrow();
    expect(() =>
      verifyIdToken(sign({ ...claims, nonce: 'other' }), jwks, expected),
    ).toThrow();
    expect(() =>
      verifyIdToken(sign({ ...claims, azp: 'other' }), jwks, expected),
    ).toThrow();
    expect(() =>
      verifyIdToken(sign({ nonce: 'nonce' }), jwks, expected),
    ).toThrow();
  });

  it('refuses an expired or unsigned token', () => {
    expect(() =>
      verifyIdToken(sign(claims, { expiresIn: -10 }), jwks, expected),
    ).toThrow();

    const [header, payload] = sign(claims).split('.');
    const none = Buffer.from(JSON.stringify({ alg: 'none', kid: 'rsa' }))
      .toString('base64url')
      .concat('.', payload, '.');
    expect(() => verifyIdToken(none, jwks, expected)).toThrow();
    expect(() =>
      verifyIdToken(`${header}.${payload}.`, jwks, expected),
    ).toThrow();
  });

  it('refuses a token signed with the public key as an HMAC secret', () => {
    const publicPem = rsa.publicKey.export({ type: 'spki', format: 'pem' });
    const forged = new JwtService().sign(claims, {
      secret: publicPem.toString(),
      algorithm: 'HS256',
      keyid: 'rsa',
      issuer: expected.issuer,
      audience: expected.clientId,
    });
    expect(() => verifyIdToken(forged, jwks, expected)).toThrow();
  });
});

describe('oidc helpers', () => {
  it('makes the S256 challenge of RFC 7636', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('reads a cookie of the header', () => {
    expect(readCookie('a=1; reiverr_oidc=x.y.z; b=2', 'reiverr_oidc')).toBe(
      'x.y.z',
    );
    expect(readCookie('a=1', 'reiverr_oidc')).toBeUndefined();
    expect(readCookie(undefined, 'reiverr_oidc')).toBeUndefined();
  });

  it('form encodes the client credentials', () => {
    expect(basicAuthorization('my client', 'a:b')).toBe(
      'Basic ' + Buffer.from('my+client:a%3Ab').toString('base64'),
    );
  });
});
