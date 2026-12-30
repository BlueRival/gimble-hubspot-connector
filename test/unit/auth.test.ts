import { fail } from '@gimble/core/connector';
import { describe, expect, it, vi } from 'vitest';
import { authFor } from '../../src/auth.js';
import { authContext, fakeHttp } from './http.js';

const returnUrl = 'https://a.test/cb';
const client = { clientId: 'client-1', clientSecret: 'secret-1' };
const token = {
  token_type: 'bearer',
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  expires_in: 1800,
  hub_id: 7,
};
const account = { portalId: 7, portalName: 'Example Ltd', companyCurrency: 'USD', timeZone: 'UTC' };

function oauth() {
  const { oauth: browser, refresh, revoke } = authFor(client);
  if (browser === undefined || refresh === undefined || revoke === undefined) throw new Error('oauth');
  return { ...browser, refresh, revoke };
}

/** The address of the sign-in page. */
function page(options: Parameters<typeof authFor>[0], pkceChallenge?: string): URL {
  const pkce = pkceChallenge === undefined ? {} : { pkceChallenge };
  const made = authFor(options).oauth?.authorizationUrl({ returnUrl, state: 's1', values: {}, ...pkce });
  return new URL(made?.ok === true ? made.value : '');
}

describe('auth', () => {
  it('builds the sign-in address with the default scopes', () => {
    const url = page(client);
    expect(url.origin + url.pathname).toBe('https://app.hubspot.com/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client-1',
      redirect_uri: 'https://a.test/cb',
      scope:
        'oauth crm.objects.companies.read crm.objects.companies.write crm.objects.contacts.read ' +
        'crm.objects.contacts.write crm.objects.deals.read crm.objects.deals.write crm.objects.owners.read ' +
        'sales-email-read',
      optional_scope: 'crm.objects.leads.read crm.objects.leads.write',
      state: 's1',
    });
  });

  it('asks for the scopes of the options and no others', () => {
    const { searchParams } = page({ ...client, scopes: ['oauth', 'crm.objects.companies.read'] });
    expect([searchParams.get('scope'), searchParams.has('optional_scope')]).toEqual([
      'oauth crm.objects.companies.read',
      false,
    ]);
  });

  it('sends the PKCE challenge in the sign-in address, and its answer with the code', async () => {
    const { http, sent } = fakeHttp([token, account]);
    const { searchParams } = page(client, 'challenge-1');
    const input = { returnUrl, returned: { code: 'code-1' }, values: {}, pkceVerifier: 'verifier-1' };
    await oauth().exchange(authContext(http), input);
    expect(oauth().pkce).toBe(true);
    expect([searchParams.get('code_challenge'), searchParams.get('code_challenge_method')]).toEqual([
      'challenge-1',
      'S256',
    ]);
    expect(sent[0]).toMatchObject({ body: { value: { code: 'code-1', code_verifier: 'verifier-1' } } });
  });

  it('exchanges the code, then reads the account for the tenant', async () => {
    const { http, sent } = fakeHttp([token, account]);
    const input = { returnUrl, returned: { code: 'code-1' }, values: {} };
    const got = await oauth().exchange(authContext(http), input);
    expect(sent[0]?.body).toEqual({
      kind: 'form',
      value: {
        grant_type: 'authorization_code',
        code: 'code-1',
        redirect_uri: 'https://a.test/cb',
        client_id: 'client-1',
        client_secret: 'secret-1',
      },
    });
    expect(sent[1]?.headers).toEqual({ authorization: 'Bearer access-1' });
    expect(got).toEqual({
      ok: true,
      value: {
        credentials: {
          kind: 'oauth',
          accessToken: 'access-1',
          accessTokenExpiresAt: '2026-01-01T00:30:00.000Z',
          refreshToken: 'refresh-1',
          attributes: {},
        },
        tenant: { tenantId: '7', name: 'Example Ltd', attributes: {} },
      },
    });
  });

  it('keeps the old refresh token when a refresh names no new one', async () => {
    const { http, sent } = fakeHttp([{ access_token: 'access-2', expires_in: 1800 }]);
    const old = { kind: 'oauth', accessToken: 'access-1', refreshToken: 'refresh-1', attributes: {} } as const;
    const got = await oauth().refresh(authContext(http), old);
    expect(sent[0]?.body).toMatchObject({ value: { grant_type: 'refresh_token', refresh_token: 'refresh-1' } });
    expect(got.ok && got.value).toEqual({
      kind: 'oauth',
      accessToken: 'access-2',
      accessTokenExpiresAt: '2026-01-01T00:30:00.000Z',
      attributes: {},
    });
  });

  it('asks for a new sign-in when there is no refresh token', async () => {
    const { http, sent } = fakeHttp([]);
    const got = await oauth().refresh(authContext(http), { kind: 'oauth', accessToken: 'a', attributes: {} });
    expect(got.ok ? undefined : got.error.code).toBe('auth_required');
    expect(sent).toEqual([]);
  });

  it('revokes the refresh token', async () => {
    const { http, sent } = fakeHttp([{}]);
    const creds = { kind: 'oauth', accessToken: 'a', refreshToken: 'refresh-1', attributes: {} } as const;
    expect(await oauth().revoke(authContext(http), creds)).toEqual({ ok: true, value: undefined });
    expect(sent[0]?.url).toBe('https://api.hubapi.com/oauth/2026-09/token/revoke');
    expect(sent[0]?.body).toMatchObject({ value: { token: 'refresh-1', token_type_hint: 'refresh_token' } });
  });

  it('cannot revoke a private app token', async () => {
    const got = await oauth().revoke(authContext(fakeHttp([]).http), { kind: 'api_key', apiKey: 'k', attributes: {} });
    expect(got.ok ? undefined : got.error.code).toBe('unsupported');
  });

  it('checks a service key or a private app token by reading the account', async () => {
    const { http, sent } = fakeHttp([{ portalId: 9 }]);
    const got = await authFor({}).key?.signIn(authContext(http), { accessToken: ' pat-1 ' });
    expect(sent[0]?.headers).toEqual({ authorization: 'Bearer pat-1' });
    expect(got).toEqual({
      ok: true,
      value: {
        credentials: { kind: 'api_key', apiKey: 'pat-1', attributes: {} },
        tenant: { tenantId: '9', attributes: {} },
      },
    });
  });

  it('passes on a refusal by HubSpot, and reads no account after a refused exchange', async () => {
    const refused = fail('auth_required', 'Refused.');
    const http = { json: vi.fn(async () => Promise.resolve(refused)), text: async () => Promise.resolve(refused) };
    const old = { kind: 'oauth', accessToken: 'a', refreshToken: 'refresh-1', attributes: {} } as const;
    const input = { returnUrl, returned: {}, values: {} };
    expect(await oauth().exchange(authContext(http), input)).toEqual(refused);
    expect(http.json).toHaveBeenCalledTimes(1);
    expect(await oauth().refresh(authContext(http), old)).toEqual(refused);
    expect(await oauth().revoke(authContext(http), old)).toEqual(refused);
  });

  it('says which answer is missing when the access token is only spaces', async () => {
    const { http, sent } = fakeHttp([]);
    const got = await authFor({}).key?.signIn(authContext(http), { accessToken: '  ' });
    expect(got?.ok === false && got.error).toMatchObject({
      code: 'validation_failed',
      issues: [{ path: 'accessToken', message: 'Enter the access token.' }],
    });
    expect(sent).toEqual([]);
  });

  it('offers the sign-in in the browser only with the client id, and a key always', () => {
    expect(Object.keys(authFor({})).sort()).toEqual(['apply', 'key']);
    expect(Object.keys(authFor(client)).sort()).toEqual(['apply', 'key', 'oauth', 'refresh', 'revoke']);
  });
});
