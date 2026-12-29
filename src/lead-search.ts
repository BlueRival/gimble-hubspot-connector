// The search for leads by email address and phone number, which are those of their primary contact: the contacts are
// found first, then their leads. Written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm ("IN": at most 100 values)
// That leads can be searched by `hs_primary_contact_id` was seen on an account on 2026-12-28.
import type { Lead, Page, SearchQuery } from '@gimble/server';
import {
  type CallContext,
  decodeCursor,
  encodeCursor,
  normalizeEmail,
  type Outcome,
  phoneDigits,
} from '@gimble/server/connector';
import { z } from 'zod';
import { objectsUrl } from './api.js';
import { contactMatcher } from './contact.js';
import { leadPersonProperties } from './map/contact.js';
import { entry } from './map/record.js';
import type { Matcher } from './object.js';
import { type Found, search } from './search.js';

/** The most values HubSpot takes in one `IN` filter, so the most contacts whose leads are read at once. */
const maxContacts = 100;

/** The page of contacts the search is at, and the page of the leads of those contacts. */
const Position = z.strictObject({
  contacts: z.string().min(1).exactOptional(),
  leads: z.string().min(1).exactOptional(),
});
type Position = z.infer<typeof Position>;

/** One page of the leads a matcher finds. */
export type SearchLeads = (
  matcher: Matcher,
  page: Pick<SearchQuery, 'pageSize' | 'cursor'>,
) => Promise<Outcome<Page<Lead>>>;

async function contactPage(ctx: CallContext, query: SearchQuery, after: string | undefined): Promise<Outcome<Found>> {
  const { groups, matches } = contactMatcher(query);
  const found = await search(ctx, {
    url: `${objectsUrl('contacts')}/search`,
    operation: 'contact.search',
    groups,
    properties: [...leadPersonProperties],
    limit: maxContacts,
    ...(after === undefined ? {} : { after }),
  });
  return found.ok ? { ok: true, value: { ...found.value, results: found.value.results.filter(matches) } } : found;
}

/** HubSpot's search can lag behind a lead that got another contact, so the person it is read with is checked. */
const isFound =
  ({ field, value }: SearchQuery) =>
  ({ emails, phones }: Lead): boolean =>
    field === 'email'
      ? emails.some(({ address }) => normalizeEmail(address) === normalizeEmail(value))
      : phones.some(({ number }) => phoneDigits(number) === phoneDigits(value));

/** Where the next page starts: at the next leads of these contacts, else at the next contacts. */
function nextOf(at: Position, leads: string | undefined, contacts: string | undefined) {
  if (leads !== undefined) return { nextCursor: encodeCursor({ ...at, leads }) };
  return contacts === undefined ? {} : { nextCursor: encodeCursor({ contacts }) };
}

/** One page of the leads whose primary contact has the address or number. It can be empty and still have a next one. */
export async function leadsByPerson(
  ctx: CallContext,
  query: SearchQuery,
  searchLeads: SearchLeads,
): Promise<Outcome<Page<Lead>>> {
  const { cursor, pageSize } = query;
  const position = cursor === undefined ? ({ ok: true, value: {} } as const) : decodeCursor(cursor, Position);
  if (!position.ok) return position;
  const at: Position = position.value;
  const contacts = await contactPage(ctx, query, at.contacts);
  if (!contacts.ok) return contacts;
  const { results, after } = contacts.value;
  if (results.length === 0) return { ok: true, value: { items: [], ...nextOf(at, undefined, after) } };
  const values = results.map(({ id }) => id);
  const theirs: Matcher = {
    groups: [[{ propertyName: 'hs_primary_contact_id', operator: 'IN', values }]],
    matches: () => true,
  };
  const leads = await searchLeads(theirs, { ...entry('pageSize', pageSize), ...entry('cursor', at.leads) });
  if (!leads.ok) return leads;
  const { items, nextCursor } = leads.value;
  return { ok: true, value: { items: items.filter(isFound(query)), ...nextOf(at, nextCursor, after) } };
}
