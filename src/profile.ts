// The facts about HubSpot that do not depend on the options, from:
// https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines
// https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm
// https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/account-service-keys
// https://developers.hubspot.com/docs/apps/legacy-apps/private-apps/overview
import type { InputField, LimitRule } from '@gimble/core/connector';

export const displayName = 'HubSpot';

/** What to ask a person who signs in with a key. */
export const accessToken: InputField = {
  key: 'accessToken',
  label: 'Access token',
  help: 'A service key of the HubSpot account, or the access token of a private app.',
  type: 'secret',
  required: true,
};

/** The hosts that credentials go to. */
export const allowedHosts = ['api.hubapi.com', 'api.hubspot.com'] as const;

/**
 * A marketplace app has the same limit in every account. The limit of a service key or a private app depends on the
 * plan of the account: this is the lowest one, of Free and Starter.
 */
export const limits: readonly LimitRule[] = [
  { kind: 'rate', scope: 'tenant', credentialKinds: ['oauth'], limit: 110, windowMs: 10_000 },
  { kind: 'rate', scope: 'tenant', credentialKinds: ['api_key'], limit: 100, windowMs: 10_000 },
  {
    kind: 'rate',
    scope: 'tenant',
    operations: [
      'organization.search',
      'contact.search',
      'lead.search',
      'deal.search',
      'note.search',
      'task.search',
      'call.search',
      'meeting.search',
      'email.search',
    ],
    limit: 5,
    windowMs: 1000,
  },
];
