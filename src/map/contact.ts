// How HubSpot contact records become unified contacts and back, written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/guide
// https://developers.hubspot.com/docs/api-reference/latest/crm/properties/guide
import { Contact, type ContactUpdate, EmailAddress, LocalDate, PhoneNumber } from '@gimble/core';
import type { Outcome } from '@gimble/core/connector';
import type { Linked } from '../links.js';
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

/** The parts of the one address HubSpot keeps on a contact, by unified address field. */
const addressProperties = {
  line1: 'address',
  city: 'city',
  region: 'state',
  postalCode: 'zip',
  country: 'country',
} as const;

/** The property behind each kind of phone number HubSpot keeps on a contact. The first is the primary one. */
const phoneProperties = { work: 'phone', mobile: 'mobilephone', fax: 'fax' } as const;

/** The text properties of the person a contact is, which a lead reads from its primary contact. */
const personText = { firstName: 'firstname', lastName: 'lastname', title: 'jobtitle' } as const;

const textProperties = { ...personText, ownerId: 'hubspot_owner_id' } as const;

/** The addresses of a contact besides `email`, joined with semicolons (seen on an account on 2026-12-24). */
export const moreEmails = 'hs_additional_emails';

/** Free text in HubSpot, so it is read only when it holds a date. */
const birthdayProperty = 'date_of_birth';

/** The contact properties that back unified fields, by property name. */
export const contactUnified: UnifiedProperties = {
  ...Object.fromEntries(Object.entries(textProperties).map(([field, name]) => [name, field])),
  email: 'emails',
  [moreEmails]: 'emails',
  [birthdayProperty]: 'birthday',
  ...Object.fromEntries(Object.values(phoneProperties).map((name) => [name, 'phones'])),
  ...Object.fromEntries(Object.values(addressProperties).map((name) => [name, 'addresses'])),
  createdate: 'createdAt',
  lastmodifieddate: 'updatedAt',
  hs_object_id: 'id',
};

/** The addresses of a contact, the primary one first. */
export function emailsOf(properties: Properties): readonly EmailAddress[] {
  const others = (properties[moreEmails] ?? '').split(';');
  return [text(properties, 'email'), ...others].flatMap((address, at) => {
    const parsed = EmailAddress.safeParse({ address, kind: 'other', primary: at === 0 });
    return parsed.success ? [parsed.data] : [];
  });
}

function phonesOf(properties: Properties): readonly PhoneNumber[] {
  return Object.entries(phoneProperties).flatMap(([kind, key]) => {
    const parsed = PhoneNumber.safeParse({ number: text(properties, key), kind, primary: kind === 'work' });
    return parsed.success ? [parsed.data] : [];
  });
}

/** The fields of the person a contact is: names, job title and contact points. */
export type Person = Pick<Contact, 'firstName' | 'lastName' | 'title' | 'emails' | 'phones' | 'addresses'>;

/** The free text contact properties a lead reads its organization name and website from. */
export const leadText = { organizationName: 'company', website: 'website' } as const;

/** What a lead reads from its primary contact. */
export type LeadPerson = Person & { readonly [field in keyof typeof leadText]?: string };

export const leadPersonOf = (properties: Properties): LeadPerson => ({
  ...texts(properties, leadText),
  ...personOf(properties),
});

/** The contact properties that hold what a lead reads. */
export const leadPersonProperties: readonly string[] = [
  ...Object.values(leadText),
  ...Object.values(personText),
  'email',
  moreEmails,
  ...Object.values(phoneProperties),
  ...Object.values(addressProperties),
];

/** The person a HubSpot contact record holds. */
export function personOf(properties: Properties): Person {
  return {
    ...texts(properties, personText),
    emails: emailsOf(properties),
    phones: phonesOf(properties),
    addresses: addressOf(properties, addressProperties),
  };
}

/** The full name of a person: the names, else the first email address, else `fallback`. */
export function nameOf({ firstName, lastName, emails }: Person, fallback: string): string {
  const name = [firstName, lastName].filter((part) => part !== undefined).join(' ');
  return name === '' ? (emails[0]?.address ?? fallback) : name;
}

/** The unified contact of a HubSpot contact record, with the primary organization it links to. */
export function contactOf(record: VendorRecord, view: View, linked: Linked = {}): Contact {
  const { properties } = record;
  const person = personOf(properties);
  return Contact.parse({
    ...metaOf(record, view),
    ...texts(properties, textProperties),
    ...person,
    ...entry('birthday', LocalDate.safeParse(properties[birthdayProperty]).data),
    ...linked,
    name: nameOf(person, record.id),
    status: 'active',
  });
}

/**
 * The primary address and the others. Both properties are always sent: HubSpot can keep the old primary address as an
 * additional one when only `email` changes.
 */
function emailSent(emails: ContactUpdate['emails']): Outcome<Sent> {
  if (emails === undefined) return { ok: true, value: {} };
  if (emails.some(({ address }) => address.includes(';')))
    return invalid('emails', 'An email address cannot hold a semicolon. Give each address as an item of its own.');
  const main = emails.find(({ primary }) => primary) ?? emails[0];
  const others = emails.filter((email) => email !== main).map(({ address }) => address);
  return { ok: true, value: { email: main?.address ?? '', [moreEmails]: others.join(';') } };
}

const onePerKind = 'This CRM keeps one work, one mobile and one fax number on a contact. Give at most one of each.';

function phoneSent(phones: ContactUpdate['phones']): Outcome<Sent> {
  if (phones === undefined) return { ok: true, value: {} };
  const sent = new Map<string, string>(Object.values(phoneProperties).map((key) => [key, '']));
  for (const { kind, number } of phones) {
    const key = Object.entries(phoneProperties).find(([name]) => name === kind)?.[1];
    if (key === undefined || sent.get(key) !== '') return invalid('phones', onePerKind);
    sent.set(key, number);
  }
  return { ok: true, value: Object.fromEntries(sent) };
}

/** The HubSpot properties to send for a create or an update of a contact. */
export function contactProperties(changes: ContactUpdate, view: View, clear: readonly string[] = []): Outcome<Sent> {
  return joinSent(contactUnified, clear, [
    { ok: true, value: { ...textSent(changes, textProperties), ...entry(birthdayProperty, changes.birthday) } },
    emailSent(changes.emails),
    phoneSent(changes.phones),
    addressSent(changes.addresses, addressProperties, 'This CRM keeps one address on a contact. Give at most one.'),
    customSent(changes.customFields, view.settings),
  ]);
}
