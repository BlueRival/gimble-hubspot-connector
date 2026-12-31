// How HubSpot organization records become unified organizations and back, written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/companies/guide
// https://developers.hubspot.com/docs/api-reference/latest/crm/properties/guide
// https://knowledge.hubspot.com/properties/hubspot-crm-default-company-properties
import { Organization, type OrganizationUpdate, Decimal, PhoneNumber } from '@gimble/core';
import { normalizeDomain, type Outcome, type TenantSettings } from '@gimble/core/connector';
import type { VendorRecord } from '../vendor/record.js';
import type { UnifiedProperties } from './fields.js';
import {
  addressOf,
  addressSent,
  customSent,
  entry,
  invalid,
  joinSent,
  metaOf,
  type Properties,
  type Sent,
  text,
  textSent,
  texts,
  type View,
} from './record.js';

/** The parts of the one address HubSpot keeps on an organization, by unified address field. */
const addressProperties = {
  line1: 'address',
  line2: 'address2',
  city: 'city',
  region: 'state',
  postalCode: 'zip',
  country: 'country',
  countryCode: 'hs_country_code',
} as const;

/** The organization properties that back unified fields, by property name. */
export const organizationUnified: UnifiedProperties = {
  name: 'name',
  domain: 'domain',
  website: 'website',
  industry: 'industry',
  description: 'description',
  numberofemployees: 'employeeCount',
  annualrevenue: 'annualRevenue',
  hs_parent_company_id: 'parentOrganizationId',
  hubspot_owner_id: 'ownerId',
  phone: 'phones',
  ...Object.fromEntries(Object.values(addressProperties).map((name) => [name, 'addresses'])),
  createdate: 'createdAt',
  hs_lastmodifieddate: 'updatedAt',
  hs_object_id: 'id',
};

/** The unified fields that are one text property each, with the property. */
const textProperties = {
  name: 'name',
  website: 'website',
  industry: 'industry',
  description: 'description',
  ownerId: 'hubspot_owner_id',
} as const;

function phonesOf(properties: Properties): readonly PhoneNumber[] {
  const parsed = PhoneNumber.safeParse({ number: text(properties, 'phone'), kind: 'work', primary: true });
  return parsed.success ? [parsed.data] : [];
}

function countOf(value: string | undefined) {
  return value !== undefined && /^[0-9]+$/.test(value) ? Number(value) : undefined;
}

function revenueOf(value: string | undefined, { defaultCurrency }: TenantSettings) {
  const amount = Decimal.safeParse(value);
  return amount.success ? { amount: amount.data, ...entry('currency', defaultCurrency) } : undefined;
}

function detailsOf(properties: Properties, settings: TenantSettings) {
  const domain = text(properties, 'domain');
  return {
    ...texts(properties, textProperties),
    ...entry('domain', domain === undefined ? undefined : normalizeDomain(domain)),
    ...entry('employeeCount', countOf(text(properties, 'numberofemployees'))),
    ...entry('annualRevenue', revenueOf(text(properties, 'annualrevenue'), settings)),
    ...entry('parentOrganizationId', text(properties, 'hs_parent_company_id')),
  };
}

/** The organization of a HubSpot company record. A new company does not show its parent, so `parentId` gives it. */
export function organizationOf(record: VendorRecord, view: View, parentId?: string): Organization {
  const { properties } = record;
  const details = detailsOf(properties, view.settings);
  return Organization.parse({
    type: 'company',
    ...metaOf(record, view),
    ...details,
    ...entry('parentOrganizationId', parentId),
    name: details['name'] ?? details['domain'] ?? record.id,
    emails: [],
    phones: phonesOf(properties),
    addresses: addressOf(properties, addressProperties),
    status: 'active',
  });
}

function phoneProperties(phones: OrganizationUpdate['phones']): Outcome<Sent> {
  if (phones === undefined) return { ok: true, value: {} };
  const [first, ...rest] = phones;
  if (rest.length > 0)
    return invalid('phones', 'This CRM keeps one phone number on an organization. Give at most one.');
  return { ok: true, value: { phone: first?.number ?? '' } };
}

const sameCurrency = 'This CRM keeps amounts in the currency of the account. Give the amount in that currency.';

function detailProperties(changes: OrganizationUpdate, { defaultCurrency }: TenantSettings): Outcome<Sent> {
  const { annualRevenue, employeeCount, domain } = changes;
  if (annualRevenue?.currency !== undefined && annualRevenue.currency !== defaultCurrency) {
    return invalid('annualRevenue', sameCurrency);
  }
  const value = {
    ...textSent(changes, textProperties),
    ...entry('domain', domain),
    ...entry('numberofemployees', employeeCount === undefined ? undefined : String(employeeCount)),
    ...entry('annualrevenue', annualRevenue?.amount),
  };
  return { ok: true, value };
}

/** The HubSpot properties to send for a create or an update of an organization. */
export function organizationProperties(
  changes: OrganizationUpdate,
  view: View,
  clear: readonly string[] = [],
): Outcome<Sent> {
  return joinSent(organizationUnified, clear, [
    detailProperties(changes, view.settings),
    phoneProperties(changes.phones),
    addressSent(
      changes.addresses,
      addressProperties,
      'This CRM keeps one address on an organization. Give at most one.',
    ),
    customSent(changes.customFields, view.settings),
  ]);
}
