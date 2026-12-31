// The organization handlers, written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/companies/guide
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/companies/get-companies
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/companies/get-company
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/companies/create-company
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/companies/update-company
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/companies/delete-company
// https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm
import type { Organization, OrganizationCreate, OrganizationUpdate, SearchQuery } from '@gimble/core';
import { type FeatureOf, normalizeDomain, normalizeName } from '@gimble/core/connector';
import { organizationToParent } from './links.js';
import { organizationOf, organizationProperties } from './map/organization.js';
import { entry } from './map/record.js';
import { objectHandler, type Matcher } from './object.js';
import { createOnly, readOnly, readWrite, unreadable } from './features.js';
import { primaryRelink } from './relink.js';

/** The HubSpot filter for a search, and the test each record it returns must pass to be an exact match. */
function matcherOf({ field, value }: SearchQuery): Matcher {
  if (field === 'domain') {
    const domain = normalizeDomain(value);
    const values = [domain, `www.${domain}`];
    return {
      groups: [[{ propertyName: 'domain', operator: 'IN', values }]],
      matches: ({ properties }) => normalizeDomain(properties['domain'] ?? '') === domain,
    };
  }
  const name = normalizeName(value);
  return {
    groups: [[{ propertyName: 'name', operator: 'EQ', value: name }]],
    matches: ({ properties }) => normalizeName(properties['name'] ?? '') === name,
  };
}

const parent = 'parentOrganizationId';
const parentRelink = primaryRelink(parent, organizationToParent);

const base = objectHandler<Organization, OrganizationCreate, OrganizationUpdate, string | undefined>({
  objectType: 'organization',
  path: 'companies',
  modifiedProperty: 'hs_lastmodifieddate',
  merges: true,
  read: (record, view, parentId) => organizationOf(record, view, parentId),
  // The property that shows the parent is HubSpot's own: the parent is changed through its association.
  properties: (changes, view, clear) =>
    organizationProperties(
      changes,
      view,
      clear.filter((name) => name !== parent),
    ),
  created: ({ parentOrganizationId: id }) => ({
    ok: true,
    value: {
      properties: {},
      associations: id === undefined ? [] : [{ id, typeId: organizationToParent.typeId }],
      linked: id,
    },
  }),
  relinks: ({ parentOrganizationId }, clear) => ({ ok: true, value: parentRelink(parentOrganizationId, clear) }),
  matcherOf,
});

const update: typeof base.update = async (ctx, id, edit) => {
  const got = await base.update(ctx, id, edit);
  const { parentOrganizationId } = edit.changes;
  if (!got.ok || (parentOrganizationId === undefined && !(edit.options.clear ?? []).includes(parent))) return got;
  // The property that shows the parent can still hold the old one, so the parent is given as it was written.
  const { parentOrganizationId: _, ...organization } = got.value;
  return { ok: true, value: { ...organization, ...entry(parent, parentOrganizationId) } };
};

export const organizations: typeof base = { ...base, update };

/** What organizations support. */
export const organizationFeatures: FeatureOf<'organization'> = {
  types: [{ key: 'company', label: 'Company' }],
  modifiedSince: 'best_effort',
  searchFields: ['domain', 'name'],
  searchConsistency: 'eventual',
  customFields: true,
  optimisticConcurrency: false,
  deletion: 'recoverable',
  fields: {
    type: createOnly,
    name: { ...readWrite, requiredOnCreate: true, clearable: false },
    domain: readWrite,
    website: readWrite,
    industry: readWrite,
    description: readWrite,
    employeeCount: readWrite,
    annualRevenue: readWrite,
    parentOrganizationId: readWrite,
    ownerId: readWrite,
    emails: unreadable,
    phones: { ...readWrite, clearable: false },
    addresses: { ...readWrite, clearable: false },
    status: readOnly,
  },
};
