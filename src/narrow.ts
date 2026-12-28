// What a connection supports when its account has no leads or its key cannot read emails, written from:
// https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/scopes (leads need a paid plan)
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/leads/get-leads
// https://developers.hubspot.com/docs/api-reference/latest/crm/activities/emails/guide
import type { ErrorCode } from '@gimble/server';
import type { CallContext, FeatureOf, HttpRequest, ObjectFeatures, Outcome } from '@gimble/server/connector';
import { objectsUrl } from './api.js';
import { classify } from './classify.js';
import { RecordPage } from './vendor/record.js';

const oneOf = (path: string, operation: string): HttpRequest => ({
  method: 'GET',
  url: objectsUrl(path),
  operation,
  query: { limit: '1' },
  retrySafe: true,
  auth: 'grant',
});

/**
 * The answers that say this connection has no leads. HubSpot documents 403 for a missing scope, and does not
 * say how it answers an account without leads, so every refusal of this plain request counts.
 */
const refusals: ReadonlySet<ErrorCode> = new Set(['permission_denied', 'not_found', 'validation_failed', 'rejected']);

const noLeads = <F extends Pick<FeatureOf<'note'>, 'maxLinks'>>(feature: F): F => ({
  ...feature,
  maxLinks: { ...feature.maxLinks, lead: 0 },
});

function withoutLeads({ lead: _, note, task, call, meeting, email, ...others }: ObjectFeatures): ObjectFeatures {
  return {
    ...others,
    ...(note && { note: noLeads(note) }),
    ...(task && { task: noLeads(task) }),
    ...(call && { call: noLeads(call) }),
    ...(meeting && { meeting: noLeads(meeting) }),
    ...(email && { email: noLeads(email) }),
  };
}

/** The features of a connection: it has leads, and links to them, only when it can read them. */
async function withLeads(ctx: CallContext, features: ObjectFeatures): Promise<Outcome<ObjectFeatures>> {
  const got = await ctx.http.json(oneOf('leads', 'lead.list'), RecordPage, classify);
  if (got.ok) return { ok: true, value: features };
  return refusals.has(got.error.code) ? { ok: true, value: withoutLeads(features) } : got;
}

/** Emails need a scope of their own, `sales-email-read`: without it HubSpot answers 403 (seen on 2026-12-23). */
async function withEmails(ctx: CallContext, features: ObjectFeatures): Promise<Outcome<ObjectFeatures>> {
  const got = await ctx.http.json(oneOf('emails', 'email.list'), RecordPage, classify);
  if (got.ok) return { ok: true, value: features };
  if (got.error.code !== 'permission_denied') return got;
  const { email: _, ...others } = features;
  return { ok: true, value: others };
}

/** The features of a connection: without the leads and the emails that its account or key does not allow. */
export async function narrow(ctx: CallContext, features: ObjectFeatures): Promise<Outcome<ObjectFeatures>> {
  const leads = await withLeads(ctx, features);
  return leads.ok ? withEmails(ctx, leads.value) : leads;
}
