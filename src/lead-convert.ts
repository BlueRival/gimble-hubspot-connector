// The conversion of a lead. HubSpot documents no call for it. A lead there counts as converted while its stage is in
// the category "Qualified", and the records it became are the primary ones it is associated with, so this makes those
// records and links, then moves the lead. Written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/leads/guide ("If you remove all primary
// associations to the lead, the lead will automatically be deleted")
// https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide (580 and 582, "Lead
// to primary" organization and deal)
// https://developers.hubspot.com/docs/api-reference/latest/crm/pipelines/guide
// Seen on an account on 2026-12-28: a stage of a lead pipeline has `leadState` in its metadata, `QUALIFIED` for one
// that counts as converted. HubSpot deleted every lead that got another primary contact, within seconds, so a lead
// converts into its own contact only.
import {
  OrganizationCreate,
  DealCreate,
  type LeadConvert,
  type LeadConvertResult,
  type RecordRef,
  RemoteId,
} from '@gimble/core';
import { type CallContext, fail, type HttpRequest, type Outcome } from '@gimble/core/connector';
import { objectsUrl, pipelinesUrl } from './api.js';
import { classify } from './classify.js';
import { organizations } from './organization.js';
import { deals } from './deal.js';
import {
  contactToOrganization,
  leadToOrganization,
  leadToDeal,
  primaryOrganizations,
  primaryContacts,
  primaryLeadOrganizations,
} from './links.js';
import { convertedStages, leadPipeline, leadStage } from './map/lead.js';
import { entry, invalid } from './map/record.js';
import { peopleOf } from './people.js';
import { everyPipeline, placeOf } from './pipeline.js';
import { type Relink, relinked } from './relink.js';
import { PipelineList } from './vendor/pipeline.js';
import { VendorRecord } from './vendor/record.js';

const operation = 'lead.convert';
const nothing = { ok: true, value: undefined } as const;

const reading = (url: string): HttpRequest => ({ method: 'GET', url, operation, retrySafe: true, auth: 'grant' });
const leadUrl = (id: string) => `${objectsUrl('leads')}/${encodeURIComponent(id)}`;

/** The stage that converts the lead: the first qualified one of its pipeline. */
async function stageFor(ctx: CallContext, id: RemoteId): Promise<Outcome<string>> {
  const query = { properties: [leadPipeline, leadStage].join(',') };
  const lead = await ctx.http.json({ ...reading(leadUrl(id)), query }, VendorRecord, classify);
  if (!lead.ok) return lead;
  const every = await ctx.http.json(reading(pipelinesUrl('leads')), PipelineList, classify);
  if (!every.ok) return every;
  const { properties } = lead.value.value;
  const stages = convertedStages(every.value.value.results, properties);
  if (stages.some((stage) => stage === properties[leadStage])) {
    return fail('conflict', 'This lead was already converted. Read it to find what it became.');
  }
  const [stage] = stages;
  return stage === undefined
    ? fail('rejected', 'The pipeline of this lead has no stage for qualified leads. Ask an administrator to add one.')
    : { ok: true, value: stage };
}

/** The organization to convert into: one that is there, one to make, or none. */
interface Target {
  readonly id?: string;
  readonly create?: OrganizationCreate;
}

/** The organization the lead already links to, else one made from the organization name and website of its contact. */
async function ownOrganization(
  ctx: CallContext,
  { id, contactId, ownerId }: { readonly id: RemoteId; readonly contactId: string; readonly ownerId?: RemoteId },
): Promise<Outcome<Target>> {
  const linked = await primaryLeadOrganizations(ctx, [id]);
  if (!linked.ok) return linked;
  const organizationId = linked.value.get(id);
  if (organizationId !== undefined) return { ok: true, value: { id: organizationId } };
  const people = await peopleOf(ctx, [contactId]);
  if (!people.ok) return people;
  const { organizationName: name, website } = people.value.get(contactId) ?? {};
  if (name === undefined) {
    return invalid(
      'organization',
      'This lead has no organization name to make an organization from. Write its organizationName first.',
    );
  }
  const create = OrganizationCreate.parse({ name, ...entry('website', website), ...entry('ownerId', ownerId) });
  return { ok: true, value: { create } };
}

/** Whether the pipeline and the stage the deal names are there. Without either, HubSpot's default pipeline is used. */
async function placeChecked(ctx: CallContext, { deal }: LeadConvert): Promise<Outcome<void>> {
  if (deal?.pipelineId === undefined && deal?.stageId === undefined) return nothing;
  const every = await everyPipeline(ctx, operation);
  if (!every.ok) return every;
  const place = placeOf(every.value, deal);
  if (place.ok) return nothing;
  const issues = place.error.issues?.map((issue) => ({ ...issue, path: `deal.${issue.path}` }));
  return { ...place, error: { ...place.error, ...entry('issues', issues) } };
}

/** What a conversion works with, all of it checked before the first write. */
interface Plan {
  readonly id: RemoteId;
  readonly input: LeadConvert;
  readonly stage: string;
  readonly contactId: RemoteId;
  readonly organization: Target;
}

/** The primary contact of the lead, which is the person it becomes, or why it cannot become the one asked for. */
async function ownContact(ctx: CallContext, id: RemoteId, { contact }: LeadConvert): Promise<Outcome<RemoteId>> {
  const primary = await primaryContacts(ctx, [id]);
  if (!primary.ok) return primary;
  const own = primary.value.get(id);
  if (own === undefined) return fail('rejected', 'This lead has no primary contact. Give it one in the CRM first.');
  if (contact.mode === 'existing' && contact.id !== own) {
    return fail('unsupported', "This CRM converts a lead into its own contact only. Use the contact mode 'create'.");
  }
  return { ok: true, value: RemoteId.parse(own) };
}

async function planned(ctx: CallContext, id: RemoteId, input: LeadConvert): Promise<Outcome<Plan>> {
  const stage = await stageFor(ctx, id);
  if (!stage.ok) return stage;
  const place = await placeChecked(ctx, input);
  if (!place.ok) return place;
  const contact = await ownContact(ctx, id, input);
  if (!contact.ok) return contact;
  const plan = { id, input, stage: stage.value, contactId: contact.value };
  const { organization, ownerId } = input;
  if (organization.mode === 'none') return { ok: true, value: { ...plan, organization: {} } };
  if (organization.mode === 'existing') return { ok: true, value: { ...plan, organization: { id: organization.id } } };
  const own = await ownOrganization(ctx, { id, contactId: contact.value, ...entry('ownerId', ownerId) });
  return own.ok ? { ok: true, value: { ...plan, organization: own.value } } : own;
}

/** The ids of the records a lead becomes, as far as they are known, and the records made for it so far. */
interface Progress {
  readonly organizationId?: RemoteId;
  readonly dealId?: RemoteId;
  readonly made: readonly RecordRef[];
}

type Step = (ctx: CallContext, plan: Plan, progress: Progress) => Promise<Outcome<Progress>>;

const primaryLink = (field: string, relation: Relink['relation'], id: string): Relink => ({
  field,
  relation,
  wanted: [id],
  primary: true,
});

const organizationStep: Step = async (ctx, { organization }, progress) => {
  if (organization.create === undefined) {
    return {
      ok: true,
      value:
        organization.id === undefined ? progress : { ...progress, organizationId: RemoteId.parse(organization.id) },
    };
  }
  const made = await organizations.create(ctx, organization.create);
  if (!made.ok) return made;
  const { id } = made.value;
  return { ok: true, value: { organizationId: id, made: [...progress.made, { objectType: 'organization', id }] } };
};

/** Links the lead to the organization, and the contact too when it has no primary organization of its own. */
const organizationLinkStep: Step = async (ctx, { id, contactId }, progress) => {
  const { organizationId } = progress;
  if (organizationId === undefined) return { ok: true, value: progress };
  const lead = await relinked(ctx, id, [primaryLink('organization.id', leadToOrganization, organizationId)]);
  if (!lead.ok) return lead;
  const own = await primaryOrganizations(ctx, [contactId]);
  if (!own.ok) return own;
  if (own.value.has(contactId)) return { ok: true, value: progress };
  const contact = await relinked(ctx, contactId, [
    primaryLink('organization.id', contactToOrganization, organizationId),
  ]);
  return contact.ok ? { ok: true, value: progress } : contact;
};

const dealStep: Step = async (ctx, { input: { deal, ownerId }, contactId }, progress) => {
  if (deal === undefined) return { ok: true, value: progress };
  const links = {
    contactIds: [contactId],
    ...entry('organizationId', progress.organizationId),
    ...entry('ownerId', ownerId),
  };
  const made = await deals.create(ctx, DealCreate.parse({ ...deal, ...links }));
  if (!made.ok) return made;
  const { id } = made.value;
  return { ok: true, value: { ...progress, dealId: id, made: [...progress.made, { objectType: 'deal', id }] } };
};

const dealLinkStep: Step = async (ctx, { id }, progress) => {
  if (progress.dealId === undefined) return { ok: true, value: progress };
  const done = await relinked(ctx, id, [primaryLink('deal', leadToDeal, progress.dealId)]);
  return done.ok ? { ok: true, value: progress } : done;
};

/** Moves the lead last, so a lead shows as converted only when everything it became is there. */
const stageStep: Step = async (ctx, { id, stage }, progress) => {
  const body = { kind: 'json', value: { properties: { [leadStage]: stage } } } as const;
  const done = await ctx.http.json({ ...reading(leadUrl(id)), method: 'PATCH', body }, VendorRecord, classify);
  return done.ok ? { ok: true, value: progress } : done;
};

const steps: readonly Step[] = [organizationStep, organizationLinkStep, dealStep, dealLinkStep, stageStep];

export async function convertLead(
  ctx: CallContext,
  id: RemoteId,
  input: LeadConvert,
): Promise<Outcome<LeadConvertResult>> {
  const plan = await planned(ctx, id, input);
  if (!plan.ok) return plan;
  let progress: Progress = { made: [] };
  for (const step of steps) {
    const done = await step(ctx, plan.value, progress);
    if (!done.ok) {
      return progress.made.length === 0 ? done : { ...done, error: { ...done.error, partial: progress.made } };
    }
    progress = done.value;
  }
  const { organizationId, dealId } = progress;
  const { contactId } = plan.value;
  return { ok: true, value: { contactId, ...entry('organizationId', organizationId), ...entry('dealId', dealId) } };
}
