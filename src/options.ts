import { LimitRule } from '@gimble/core/connector';
import { z } from 'zod';
import { API_VERSION } from './api.js';

/** The settings of the operator, set once for every account. */
export const Options = z
  .strictObject({
    /** The client id of your HubSpot app. With it and the secret, people sign in through the browser. */
    clientId: z.string().min(1).exactOptional(),
    clientSecret: z.string().min(1).exactOptional(),
    /** The scopes to request. They must match the scopes set on the app. */
    scopes: z.array(z.string().min(1)).min(1).readonly().exactOptional(),
    defaultVersion: z.enum([API_VERSION]).exactOptional(),
    /** The request limits, in place of the connector's own. For a key of an account with a higher plan. */
    limits: z.array(LimitRule).readonly().exactOptional(),
    /** How long one try of a request may take. The default is 30 seconds. */
    timeoutMs: z.number().int().positive().exactOptional(),
  })
  .refine((options) => (options.clientId === undefined) === (options.clientSecret === undefined), {
    path: ['clientSecret'],
    error: 'Give clientId and clientSecret together, or neither.',
  })
  .readonly();
export type Options = z.infer<typeof Options>;
/** What `new HubSpot()` takes. */
export type HubSpotOptions = z.input<typeof Options>;

/**
 * The scopes the supported operations need. `oauth` reads the account details. The companies scopes also cover notes,
 * tasks, calls and meetings. Contacts and deals need their own: without them HubSpot refuses the token of an app,
 * though not a service key (settled by calls on 2026-12-26). Users are owners, which need `crm.objects.owners.read`.
 * Emails need `sales-email-read` (settled by a call on 2026-12-23).
 */
export const defaultScopes = [
  'oauth',
  'crm.objects.companies.read',
  'crm.objects.companies.write',
  'crm.objects.contacts.read',
  'crm.objects.contacts.write',
  'crm.objects.deals.read',
  'crm.objects.deals.write',
  'crm.objects.owners.read',
  'sales-email-read',
] as const;

/**
 * Leads exist only on some plans. HubSpot refuses the installation in an account that lacks a required scope, and
 * drops an optional one. From:
 * https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/scopes
 */
export const optionalScopes = ['crm.objects.leads.read', 'crm.objects.leads.write'] as const;
