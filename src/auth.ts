// Sign-in, token refresh, API key checks and revocation, written from:
// https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/oauth/working-with-oauth
// https://developers.hubspot.com/docs/api-reference/latest/authentication/manage-oauth-tokens
// https://developers.hubspot.com/docs/api-reference/latest/authentication/revoke-token
// https://developers.hubspot.com/docs/api-reference/latest/account/account-information/get-account-details
import { Instant } from '@gimble/core';
import {
  type AuthContext,
  type BrowserSignIn,
  type ConnectorAuth,
  Credentials,
  type DirectSignIn,
  fail,
  type HttpRequest,
  type Outcome,
  SignedIn,
} from '@gimble/core/connector';
import { ACCOUNT_URL, AUTHORIZE_URL, REVOKE_URL, TOKEN_URL } from './api.js';
import { classify } from './classify.js';
import { defaultScopes, type Options, optionalScopes } from './options.js';
import { accessToken } from './profile.js';
import { Account, Token } from './vendor/auth.js';

type Scopes = Readonly<{ scope: string; optional_scope?: string }>;
type Client = Readonly<{ clientId: string; clientSecret: string; scopes: Scopes }>;

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/**
 * How the credentials go on a request: an access token, a service key and a private app's token all travel as a bearer
 * token.
 */
export function apply(credentials: Credentials) {
  return { headers: bearer(credentials.kind === 'oauth' ? credentials.accessToken : credentials.apiKey) };
}

function tokenRequest(form: Readonly<Record<string, string>>, retrySafe: boolean): HttpRequest {
  const body = { kind: 'form', value: form } as const;
  return { method: 'POST', url: TOKEN_URL, operation: 'oauth.token', retrySafe, auth: 'none', body };
}

/** Reads the account a token belongs to: its id becomes the tenant id. */
async function account(ctx: AuthContext, token: string, credentials: Credentials): Promise<Outcome<SignedIn>> {
  const request: HttpRequest = {
    method: 'GET',
    url: ACCOUNT_URL,
    operation: 'account.details',
    retrySafe: true,
    auth: 'none',
  };
  const got = await ctx.http.json({ ...request, headers: bearer(token) }, Account, classify);
  if (!got.ok) return got;
  const { portalId, portalName } = got.value.value;
  const name = portalName === undefined ? {} : { name: portalName };
  const tenant = { tenantId: String(portalId), attributes: {}, ...name };
  return { ok: true, value: SignedIn.parse({ credentials, tenant }) };
}

function credentialsOf(ctx: AuthContext, token: Token, refreshToken: string | undefined): Credentials {
  const expiresAt = Instant.parse(new Date(ctx.clock.now() + token.expires_in * 1000).toISOString());
  return Credentials.parse({
    kind: 'oauth',
    accessToken: token.access_token,
    accessTokenExpiresAt: expiresAt,
    attributes: {},
    ...(refreshToken === undefined ? {} : { refreshToken }),
    ...(token.scopes === undefined ? {} : { scopes: token.scopes }),
  });
}

/** Revokes the refresh token, which ends the sign-in. */
async function revoke(
  ctx: AuthContext,
  credentials: Credentials,
  secrets: Readonly<Record<string, string>>,
): Promise<Outcome<void>> {
  if (credentials.kind !== 'oauth' || credentials.refreshToken === undefined) {
    return fail('unsupported', 'Only a sign-in with a refresh token can be revoked here.');
  }
  const value = { token: credentials.refreshToken, token_type_hint: 'refresh_token', ...secrets };
  const request = { method: 'POST', url: REVOKE_URL, operation: 'oauth.revoke', retrySafe: true } as const;
  const done = await ctx.http.text({ ...request, auth: 'none', body: { kind: 'form', value } }, classify);
  return done.ok ? { ok: true, value: undefined } : done;
}

type Secrets = Readonly<{ client_id: string; client_secret: string }>;

/** The sign-in of a person at HubSpot. HubSpot sends the browser back with `code` and `state`. */
function browserSignIn({ clientId, scopes }: Client, secrets: Secrets): BrowserSignIn {
  return {
    fields: [],
    // Not in the docs. A sign-in with a challenge was refused without its answer (2026-12-26).
    pkce: true,
    authorizationUrl: ({ returnUrl, state, pkceChallenge }) => {
      const pkce = pkceChallenge === undefined ? {} : { code_challenge: pkceChallenge, code_challenge_method: 'S256' };
      const query = { client_id: clientId, redirect_uri: returnUrl, ...scopes, state, ...pkce };
      return { ok: true, value: `${AUTHORIZE_URL}?${new URLSearchParams(query).toString()}` };
    },
    exchange: async (ctx, { returnUrl, returned, pkceVerifier }) => {
      const verifier = pkceVerifier === undefined ? {} : { code_verifier: pkceVerifier };
      const code = returned['code'] ?? '';
      const form = { grant_type: 'authorization_code', code, redirect_uri: returnUrl, ...verifier, ...secrets };
      const got = await ctx.http.json(tokenRequest(form, false), Token, classify);
      if (!got.ok) return got;
      const token = got.value.value;
      return account(ctx, token.access_token, credentialsOf(ctx, token, token.refresh_token));
    },
  };
}

function withApp(client: Client): Omit<ConnectorAuth, 'apply'> {
  const secrets = { client_id: client.clientId, client_secret: client.clientSecret };
  return {
    oauth: browserSignIn(client, secrets),
    refresh: async (ctx, credentials) => {
      if (credentials.kind !== 'oauth' || credentials.refreshToken === undefined) {
        return fail('auth_required', 'These credentials cannot be refreshed. Sign in again.');
      }
      const form = { grant_type: 'refresh_token', refresh_token: credentials.refreshToken, ...secrets };
      const got = await ctx.http.json(tokenRequest(form, false), Token, classify);
      // A refresh that names no new refresh token leaves the old one valid.
      return got.ok ? { ok: true, value: credentialsOf(ctx, got.value.value, got.value.value.refresh_token) } : got;
    },
    revoke: (ctx, credentials) => revoke(ctx, credentials, secrets),
  };
}

/** The scopes of the sign-in address: those of the options and no others, or the default ones. */
const scopesFor = ({ scopes }: Options): Scopes =>
  scopes === undefined
    ? { scope: defaultScopes.join(' '), optional_scope: optionalScopes.join(' ') }
    : { scope: scopes.join(' ') };

/** A service key or the token of a private app, which a person copies from HubSpot. */
const key: DirectSignIn = {
  fields: [accessToken],
  signIn: async (ctx, values) => {
    const apiKey = values['accessToken']?.trim() ?? '';
    if (apiKey === '') {
      const issues = [{ path: 'accessToken', message: 'Enter the access token.' }];
      return fail('validation_failed', 'The access token is missing.', { issues });
    }
    return account(ctx, apiKey, Credentials.parse({ kind: 'api_key', apiKey, attributes: {} }));
  },
};

/** The ways to sign in: a key always, and the browser when the options have the id and secret of an app. */
export function authFor(options: Options): ConnectorAuth {
  const { clientId, clientSecret } = options;
  if (clientId === undefined || clientSecret === undefined) return { apply, key };
  return { apply, key, ...withApp({ clientId, clientSecret, scopes: scopesFor(options) }) };
}
