// The contact handlers, written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/guide
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/get-contacts
// https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm
import type { Contact, ContactCreate, ContactUpdate, SearchQuery } from '@gimble/server';
import {
  type CallContext,
  type FeatureOf,
  type HttpRequest,
  normalizeEmail,
  phoneDigits,
} from '@gimble/server/connector';
import { objectsUrl } from './api.js';
import { classify } from './classify.js';
import { contactOf, contactProperties, emailsOf, moreEmails } from './map/contact.js';
import { contactToCompany, primaryCompanies } from './links.js';
import { type Handlers, objectHandler, type Matcher } from './object.js';
import { readOnly, readWrite } from './features.js';
import { primaryRelink } from './relink.js';
import { VendorRecord } from './vendor/record.js';

/**
 * The properties HubSpot fills from `phone` and `mobilephone` for searches, read from an account on 2026-12-24. The
 * first two hold the digits without the country code, the others with it. All leave out zeros at the start.
 */
const searchablePhones = ['phone', 'mobile', 'international_phone', 'international_mobile'].map(
  (name) => `hs_searchable_calculated_${name}_number`,
);

function phoneMatcher(value: string): Matcher {
  const digits = phoneDigits(value);
  const sent = digits.replace(/^0+(?=\d)/, '');
  return {
    anyOf: searchablePhones.map((propertyName) => ({ propertyName, operator: 'EQ', value: sent })),
    matches: ({ properties: { phone, mobilephone } }) =>
      [phone, mobilephone].some((number) => phoneDigits(number ?? '') === digits),
  };
}

function emailMatcher(value: string): Matcher {
  const email = normalizeEmail(value);
  return {
    anyOf: [{ propertyName: 'email', operator: 'EQ', value: email }],
    // HubSpot's filter on `email` finds a contact by its additional addresses too.
    matches: ({ properties }) => emailsOf(properties).some(({ address }) => normalizeEmail(address) === email),
  };
}

/** The HubSpot filters for a search, and the test each record it returns must pass to be an exact match. */
const matcherOf = ({ field, value }: SearchQuery): Matcher =>
  field === 'phone' ? phoneMatcher(value) : emailMatcher(value);

type ContactHandlers = Handlers<Contact, ContactCreate, ContactUpdate>;

/** Takes the additional addresses off a contact. HubSpot refuses to empty the primary one while there are others. */
async function dropMoreEmails(ctx: CallContext, id: string) {
  const sent: HttpRequest = {
    method: 'PATCH',
    url: `${objectsUrl('contacts')}/${encodeURIComponent(id)}`,
    operation: 'contact.update',
    retrySafe: true,
    auth: 'grant',
    body: { kind: 'json', value: { properties: { [moreEmails]: '' } } },
  };
  return ctx.http.json(sent, VendorRecord, classify);
}

/** The handlers, with an update that empties the addresses in two writes. */
function withEmails(base: ContactHandlers): ContactHandlers {
  const update: ContactHandlers['update'] = async (ctx, id, edit) => {
    const dropped = edit.changes.emails?.length === 0 ? await dropMoreEmails(ctx, id) : undefined;
    return dropped?.ok === false ? dropped : base.update(ctx, id, edit);
  };
  return { ...base, update };
}

const contact = {
  objectType: 'contact',
  path: 'contacts',
  modifiedProperty: 'lastmodifieddate',
  merges: true,
  read: contactOf,
  properties: contactProperties,
} as const;

const companyRelink = primaryRelink('companyId', contactToCompany);

export const contacts = withEmails(
  objectHandler<Contact, ContactCreate, ContactUpdate>({
    ...contact,
    links: primaryCompanies,
    created: ({ companyId }) => ({
      ok: true,
      value: {
        properties: {},
        associations: companyId === undefined ? [] : [{ id: companyId, typeId: contactToCompany.typeId }],
        linked: companyId === undefined ? {} : { companyId },
      },
    }),
    relinks: ({ companyId }, clear) => ({ ok: true, value: companyRelink(companyId, clear) }),
    matcherOf,
  }),
);

/** Contacts written for a lead, read back without the company each one links to, which a lead does not show. */
export const leadContacts = withEmails(objectHandler<Contact, ContactCreate, ContactUpdate>(contact));

/** What contacts support. */
export const contactFeatures: FeatureOf<'contact'> = {
  modifiedSince: 'best_effort',
  searchFields: ['email', 'phone'],
  searchConsistency: 'eventual',
  customFields: true,
  optimisticConcurrency: false,
  deletion: 'recoverable',
  fields: {
    name: readOnly,
    firstName: readWrite,
    lastName: readWrite,
    title: readWrite,
    ownerId: readWrite,
    companyId: readWrite,
    birthday: readWrite,
    emails: { ...readWrite, clearable: false },
    phones: { ...readWrite, clearable: false },
    addresses: { ...readWrite, clearable: false },
    status: readOnly,
  },
};
