// The lead handlers. A lead keeps its own name, label and custom fields; the person it is (names, job title, contact
// points) lives on its primary contact, which every lead is created with. Written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/leads/guide (create needs `hs_lead_name` and an
// association to an existing contact)
// https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide (578 "Lead to
// primary contact")
// https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm
import {
  type Contact,
  type ContactUpdate,
  CustomFieldWrite,
  type Lead,
  type LeadCreate,
  type LeadUpdate,
  type Page,
  RemoteId,
  type SearchQuery,
  type UpdateOptions,
} from '@gimble/core';
import {
  type CallContext,
  fail,
  type FeatureOf,
  type LeadHandler,
  normalizeName,
  type Outcome,
} from '@gimble/core/connector';
import { leadContacts } from './contact.js';
import { createOnly, readOnly, readWrite } from './features.js';
import { leadToContact, type Links, primaryContacts, primaryLeadDeals } from './links.js';
import { type LeadPerson, leadText } from './map/contact.js';
import { isConverted, type LeadLinks, leadName, leadOf, leadProperties } from './map/lead.js';
import { entry } from './map/record.js';
import { convertLead } from './lead-convert.js';
import { leadsByPerson } from './lead-search.js';
import { objectHandler, type Matcher, type ObjectSpec, searchBy } from './object.js';
import { peopleOf } from './people.js';
import type { VendorRecord } from './vendor/record.js';

/** The primary contact of each lead, with the person it is, and the primary deal of each converted lead, by lead id. */
async function leadLinks(
  ctx: CallContext,
  ids: readonly string[],
  records: readonly VendorRecord[],
): Promise<Outcome<Links<LeadLinks>>> {
  const primary = await primaryContacts(ctx, ids);
  if (!primary.ok) return primary;
  const people = await peopleOf(ctx, [...primary.value.values()]);
  if (!people.ok) return people;
  const converted = records.filter(({ properties }) => isConverted(properties));
  const deals = await primaryLeadDeals(
    ctx,
    converted.map(({ id }) => id),
  );
  if (!deals.ok) return deals;
  const linksOf = (id: string): LeadLinks => {
    const contactId = primary.value.get(id);
    const person = contactId === undefined ? undefined : people.value.get(contactId);
    return { ...entry('contactId', contactId), ...entry('person', person), ...entry('dealId', deals.value.get(id)) };
  };
  return { ok: true, value: new Map(ids.map((id) => [id, linksOf(id)])) };
}

/** The HubSpot filter for a search by name, and the test each record it returns must pass to be an exact match. */
function nameMatcher({ value }: SearchQuery): Matcher {
  const name = normalizeName(value);
  return {
    groups: [[{ propertyName: leadName, operator: 'EQ', value }]],
    matches: ({ properties }) => normalizeName(properties[leadName] ?? '') === name,
  };
}

const spec: ObjectSpec<Lead, LeadUpdate, LeadLinks> = {
  objectType: 'lead',
  path: 'leads',
  modifiedProperty: 'hs_lastmodifieddate',
  links: leadLinks,
  read: leadOf,
  properties: leadProperties,
};
const base = objectHandler<Lead, LeadCreate, LeadUpdate, LeadLinks>(spec);

/** The unified fields a lead keeps on its primary contact. */
const personFields: readonly string[] = [
  'firstName',
  'lastName',
  'title',
  'emails',
  'phones',
  'addresses',
  'organizationName',
  'website',
];

/** The organization name and the website, which are no unified fields of a contact, as custom fields of it. */
function textChanges(changes: LeadUpdate, clear: readonly string[]): ContactUpdate {
  const sent = Object.entries(leadText).flatMap(([field, property]) => {
    const value = clear.includes(field) ? '' : changes[field === 'website' ? field : 'organizationName'];
    return value === undefined ? [] : [[property, { type: 'text', value }] as const];
  });
  return sent.length === 0 ? {} : { customFields: CustomFieldWrite.parse(Object.fromEntries(sent)) };
}

/** The changes to the person of a lead, which go to its primary contact. */
function personChanges(changes: LeadUpdate, clear: readonly string[]): ContactUpdate {
  const { firstName, lastName, title, emails, phones, addresses } = changes;
  return {
    ...textChanges(changes, clear),
    ...(firstName === undefined ? {} : { firstName }),
    ...(lastName === undefined ? {} : { lastName }),
    ...(title === undefined ? {} : { title }),
    ...(emails === undefined ? {} : { emails }),
    ...(phones === undefined ? {} : { phones }),
    ...(addresses === undefined ? {} : { addresses }),
  };
}

const personFrom = (
  { firstName, lastName, title, emails, phones, addresses }: Contact,
  { organizationName, website }: LeadCreate,
): LeadPerson => ({
  ...entry('organizationName', organizationName),
  ...entry('website', website),
  ...entry('firstName', firstName),
  ...entry('lastName', lastName),
  ...entry('title', title),
  emails,
  phones,
  addresses,
});

/**
 * Creates the contact the lead is, then the lead, named after the contact and associated to it as its primary contact.
 * When the lead cannot be made, the failure names the contact that was.
 */
async function create(ctx: CallContext, changes: LeadCreate): Promise<Outcome<Lead>> {
  const contact = await leadContacts.create(ctx, personChanges(changes, []));
  if (!contact.ok) return contact;
  const { id, name } = contact.value;
  const made = objectHandler<Lead, LeadCreate, LeadUpdate, LeadLinks>({
    ...spec,
    created: () => ({
      ok: true,
      value: {
        properties: { [leadName]: name },
        associations: [{ id, typeId: leadToContact.typeId }],
        linked: { contactId: id, person: personFrom(contact.value, changes) },
      },
    }),
  });
  const lead = await made.create(ctx, changes);
  return lead.ok ? lead : { ...lead, error: { ...lead.error, partial: [{ objectType: 'contact', id }] } };
}

/** Writes the changes to the person of a lead to its primary contact. */
async function updatePerson(
  ctx: CallContext,
  id: RemoteId,
  { changes, clear }: { readonly changes: ContactUpdate; readonly clear: readonly string[] },
) {
  const primary = await primaryContacts(ctx, [id]);
  if (!primary.ok) return primary;
  const contactId = primary.value.get(id);
  if (contactId === undefined)
    return fail('not_found', 'No lead with a primary contact has this id. Check the id; the lead may be deleted.');
  return leadContacts.update(ctx, RemoteId.parse(contactId), { changes, options: { clear } });
}

/** Writes the person fields to the primary contact, then the rest to the lead, and reads the lead back. */
async function update(
  ctx: CallContext,
  id: RemoteId,
  { changes, options }: { readonly changes: LeadUpdate; readonly options: UpdateOptions },
): Promise<Outcome<Lead>> {
  const clear = options.clear ?? [];
  const person = personChanges(changes, clear);
  const personClear = clear.filter((field) => personFields.includes(field));
  if (Object.keys(person).length > 0 || personClear.length > 0) {
    const done = await updatePerson(ctx, id, { changes: person, clear: personClear });
    if (!done.ok) return done;
  }
  const ownClear = clear.filter((field) => !personFields.includes(field));
  const own = Object.keys(changes).some((field) => !personFields.includes(field)) || ownClear.length > 0;
  return own ? base.update(ctx, id, { changes, options: { clear: ownClear } }) : base.get(ctx, id, {});
}

const searchLeads = searchBy<Lead, LeadUpdate, LeadLinks>(spec);

/** Searches by the lead's own name, or by the email address or phone number of its primary contact. */
async function search(ctx: CallContext, query: SearchQuery): Promise<Outcome<Page<Lead>>> {
  if (query.field === 'name') return searchLeads(ctx, nameMatcher(query), query);
  return leadsByPerson(ctx, query, (matcher, page) => searchLeads(ctx, matcher, page));
}

export const leads: LeadHandler = { ...base, create, update, search, convert: convertLead };

/** What leads support. */
export const leadFeatures: FeatureOf<'lead'> = {
  modifiedSince: 'best_effort',
  searchFields: ['name', 'email', 'phone'],
  searchConsistency: 'eventual',
  customFields: true,
  optimisticConcurrency: false,
  deletion: 'recoverable',
  fields: {
    name: readOnly,
    firstName: readWrite,
    lastName: readWrite,
    title: readWrite,
    // HubSpot drops an owner set later within seconds, unless the lead's contact has it (seen on 2026-12-24).
    ownerId: createOnly,
    // A contact without one shows the name of the lead's organization, so an emptied name could come back. That name is
    // a read-only property of the lead, while a write goes to the contact, where the website is.
    organizationName: { ...readWrite, clearable: false, writtenThrough: 'website' },
    website: readWrite,
    source: readOnly,
    leadStatus: readWrite,
    emails: { ...readWrite, clearable: false },
    phones: { ...readWrite, clearable: false },
    addresses: { ...readWrite, clearable: false },
    converted: readOnly,
    convertedAt: readOnly,
    convertedContactId: readOnly,
    convertedOrganizationId: readOnly,
    convertedDealId: readOnly,
    status: readOnly,
  },
};
