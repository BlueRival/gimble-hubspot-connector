// The deal handlers, written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/deals/guide (a create names the stage by its id,
// and links with 5 to an organization and 3 to a contact)
// https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide (3 "Deal to
// contact", 5 "Deal to primary organization")
// https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm
import type { Deal, DealCreate, DealUpdate, Pipeline, RemoteId, SearchQuery, UpdateOptions } from '@gimble/core';
import { type CallContext, type FeatureOf, normalizeName, type Outcome } from '@gimble/core/connector';
import { readOnly, readWrite } from './features.js';
import { dealContacts, dealToOrganization, dealToContact, type Links, primaryDealOrganizations } from './links.js';
import { dealName, dealOf, type DealLinks, dealProperties } from './map/deal.js';
import { entry } from './map/record.js';
import { objectHandler, type Matcher, type ObjectSpec } from './object.js';
import { everyPipeline, placeOf } from './pipeline.js';
import { primaryRelink, type Relink } from './relink.js';

const readPipelines = 'deal.pipelines';

const outcomesOf = (every: readonly Pipeline[]) =>
  new Map(every.flatMap(({ stages }) => stages.map(({ id, outcome }) => [id, outcome] as const)));

/** The primary organization and the contacts of each deal, and what the stages mean. */
async function dealLinks(ctx: CallContext, ids: readonly string[]): Promise<Outcome<Links<DealLinks>>> {
  const organizations = await primaryDealOrganizations(ctx, ids);
  if (!organizations.ok) return organizations;
  const contacts = await dealContacts(ctx, ids);
  if (!contacts.ok) return contacts;
  const every = await everyPipeline(ctx, readPipelines);
  if (!every.ok) return every;
  const outcomes = outcomesOf(every.value);
  const linksOf = (id: string): DealLinks => ({
    ...entry('organizationId', organizations.value.get(id)),
    contactIds: contacts.value.get(id) ?? [],
    outcomes,
  });
  return { ok: true, value: new Map(ids.map((id) => [id, linksOf(id)])) };
}

/** The HubSpot filter for a search by name, and the test each record it returns must pass to be an exact match. */
function matcherOf({ value }: SearchQuery): Matcher {
  const name = normalizeName(value);
  return {
    groups: [[{ propertyName: dealName, operator: 'EQ', value }]],
    matches: ({ properties }) => normalizeName(properties[dealName] ?? '') === name,
  };
}

const organizationRelink = primaryRelink('organizationId', dealToOrganization);

function contactRelink(contactIds: DealUpdate['contactIds'], clear: readonly string[]): readonly Relink[] {
  const wanted = contactIds ?? (clear.includes('contactIds') ? [] : undefined);
  return wanted === undefined ? [] : [{ field: 'contactIds', relation: dealToContact, wanted, primary: false }];
}

const spec: ObjectSpec<Deal, DealUpdate, DealLinks> = {
  objectType: 'deal',
  path: 'deals',
  modifiedProperty: 'hs_lastmodifieddate',
  merges: true,
  links: dealLinks,
  read: dealOf,
  properties: dealProperties,
  relinks: ({ organizationId, contactIds }, clear) => ({
    ok: true,
    value: [...organizationRelink(organizationId, clear), ...contactRelink(contactIds, clear)],
  }),
  matcherOf,
};
const base = objectHandler<Deal, DealCreate, DealUpdate, DealLinks>(spec);

/**
 * The probability to send with a write that puts a deal in a stage: that of the stage, unless the write gives one for
 * an open stage. HubSpot sets it itself a moment after a write that names none, over a value written in between: 4 of
 * 12 were lost on a test account (2026-12-24), and none when the write names it. A closed deal gets that of its stage
 * whatever was written: 16 of 16.
 */
function probabilityIn(every: readonly Pipeline[], stageId: string, { probability }: DealUpdate): DealUpdate {
  const stage = every.flatMap(({ stages }) => stages).find(({ id }) => id === stageId);
  return probability !== undefined && stage?.outcome === 'open' ? {} : entry('probability', stage?.probability);
}

/** Creates the deal in the stage it names, or the first open one, linked to its organization and contacts. */
async function create(ctx: CallContext, changes: DealCreate): Promise<Outcome<Deal>> {
  const every = await everyPipeline(ctx, readPipelines);
  if (!every.ok) return every;
  const place = placeOf(every.value, changes);
  if (!place.ok) return place;
  const { organizationId, contactIds = [] } = changes;
  const associations = [
    ...(organizationId === undefined ? [] : [{ id: organizationId, typeId: dealToOrganization.typeId }]),
    ...contactIds.map((id) => ({ id, typeId: dealToContact.typeId })),
  ];
  const linked = { ...entry('organizationId', organizationId), contactIds, outcomes: outcomesOf(every.value) };
  const made = objectHandler<Deal, DealCreate, DealUpdate, DealLinks>({
    ...spec,
    created: () => ({ ok: true, value: { properties: {}, associations, linked } }),
  });
  const probability = probabilityIn(every.value, place.value.stageId, changes);
  return made.create(ctx, { ...changes, ...place.value, ...probability });
}

interface Edit {
  readonly changes: DealUpdate;
  readonly options: UpdateOptions;
}

/** A move of a deal: where it is, where it goes, and all that the update asks for. */
interface Move {
  readonly now: Deal;
  readonly every: readonly Pipeline[];
  readonly place: DealUpdate & { readonly stageId: string };
  readonly edit: Edit;
}

/**
 * Moves the deal. HubSpot puts the probability of the new stage over a 0 that comes with the move of a lost deal, when
 * the deal had another probability before: 8 of 8 on a test account (2026-12-24). HubSpot may have set that one to 0
 * itself since, so every 0 for a lost deal is written after the move, where it stays: 12 of 12.
 */
async function move(ctx: CallContext, id: RemoteId, { now, every, place, edit }: Move): Promise<Outcome<Deal>> {
  const { changes, options } = edit;
  if (now.stageId === place.stageId) return base.update(ctx, id, { changes: { ...changes, ...place }, options });
  const own = probabilityIn(every, place.stageId, changes);
  const replaced = own.probability === undefined && Number(changes.probability) === 0 && now.outcome === 'lost';
  if (!replaced) return base.update(ctx, id, { changes: { ...changes, ...place, ...own }, options });
  const first = { ...place, ...probabilityIn(every, place.stageId, {}) };
  const moved = await base.update(ctx, id, { changes: first, options: {} });
  const { pipelineId: _, stageId: __, ...others } = changes;
  return moved.ok ? base.update(ctx, id, { changes: others, options }) : moved;
}

/** Updates the deal. One that is moved is sent its pipeline, its stage and the probability of the stage. */
async function update(ctx: CallContext, id: RemoteId, edit: Edit): Promise<Outcome<Deal>> {
  const { changes, options } = edit;
  if (changes.pipelineId === undefined && changes.stageId === undefined) return base.update(ctx, id, edit);
  const every = await everyPipeline(ctx, readPipelines);
  if (!every.ok) return every;
  const place = placeOf(every.value, changes);
  if (!place.ok) return place;
  if (changes.probability !== undefined && Number(changes.probability) !== 0) {
    const own = probabilityIn(every.value, place.value.stageId, changes);
    return base.update(ctx, id, { changes: { ...changes, ...place.value, ...own }, options });
  }
  const now = await base.get(ctx, id, {});
  return now.ok ? move(ctx, id, { now: now.value, every: every.value, place: place.value, edit }) : now;
}

export const deals: typeof base = { ...base, create, update };

/** What deals support. */
export const dealFeatures: FeatureOf<'deal'> = {
  modifiedSince: 'best_effort',
  searchFields: ['name'],
  searchConsistency: 'eventual',
  customFields: true,
  optimisticConcurrency: false,
  deletion: 'recoverable',
  fields: {
    name: { ...readWrite, requiredOnCreate: true, clearable: false },
    amount: readWrite,
    probability: { ...readWrite, clearable: false },
    closeDate: readWrite,
    lostReason: readWrite,
    organizationId: readWrite,
    ownerId: readWrite,
    source: readOnly,
    pipelineId: { ...readWrite, clearable: false },
    stageId: { ...readWrite, clearable: false },
    outcome: readOnly,
    closedAt: readOnly,
    contactIds: readWrite,
    status: readOnly,
  },
};
