// Reading records whose fields are too many to name in an address, written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/batch/get-contacts
// https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/guide (batch limit 100)
import type { ObjectType } from '@gimble/server';
import type { CallContext, Outcome } from '@gimble/server/connector';
import { classify } from './classify.js';
import { RecordBatch, type VendorRecord } from './vendor/record.js';

/**
 * The most characters of property names that go in an address. HubSpot takes 16,000 in all and refuses 24,000 with 414
 * (measured on 2026-12-26). The rest is room for the other parts of the address.
 */
const maxLength = 15_000;

const fits = (names: readonly string[]) => encodeURIComponent(names.join(',')).length <= maxLength;

/** The part of a query that names the properties, empty when they do not fit in an address. */
export const propertiesQuery = (names: readonly string[]) => (fits(names) ? { properties: names.join(',') } : {});

interface Source {
  readonly objectType: ObjectType;
  readonly url: string;
}

/**
 * The records with their properties. When the names did not fit in the address, a batch read gets the values: at most
 * 100 records, as many as a page holds. A record that is gone by then is left out.
 */
export async function withProperties(
  ctx: CallContext,
  { objectType, url }: Source,
  read: { readonly records: readonly VendorRecord[]; readonly names: readonly string[] },
): Promise<Outcome<readonly VendorRecord[]>> {
  const { records, names } = read;
  if (records.length === 0 || fits(names)) return { ok: true, value: records };
  const value = { inputs: records.map(({ id }) => ({ id })), properties: [...names], propertiesWithHistory: [] };
  const sent = { method: 'POST', url: `${url}/batch/read`, body: { kind: 'json', value } } as const;
  const operation = `${objectType}.batch_read`;
  const got = await ctx.http.json({ ...sent, operation, retrySafe: true, auth: 'grant' }, RecordBatch, classify);
  if (!got.ok) return got;
  const byId = new Map(got.value.value.results.map((record) => [record.id, record]));
  return { ok: true, value: records.flatMap(({ id }) => byId.get(id) ?? []) };
}
