import { SearchQuery } from '@gimble/server';
import { TenantSettings, type FieldCache } from '@gimble/server/connector';
import { describe, expect, it } from 'vitest';
import { leads } from '../../src/lead.js';
import { callContext, fakeHttp } from './http.js';

const cache: FieldCache = {
  definitions: async () => ({ ok: true, value: [] }),
  settings: async () => ({ ok: true, value: TenantSettings.parse({}) }),
};

const contactsUrl = 'https://api.hubapi.com/crm/objects/2026-09/contacts/search';
const leadsUrl = 'https://api.hubapi.com/crm/objects/2026-09/leads/search';
const ada = { id: '31', properties: { firstname: 'Ada', email: 'ada@example.com', phone: '+1 555 0100' } };
const grace = { id: '32', properties: { firstname: 'Grace', email: 'grace@example.com' } };
const lead = (id: string) => ({ id, properties: { hs_lead_name: `Lead ${id}` } });
const page = (results: readonly object[], after?: string) => ({
  results,
  ...(after === undefined ? {} : { paging: { next: { after } } }),
});
const batch = (...results: readonly object[]) => ({ status: 'COMPLETE', results });
const primary = (from: string, contactId: string) => ({
  from: { id: from },
  to: [{ toObjectId: contactId, associationTypes: [{ category: 'HUBSPOT_DEFINED', typeId: 578, label: 'Primary' }] }],
});

async function searched(query: object, answers: readonly object[]) {
  const { http, sent } = fakeHttp([...answers]);
  if (leads.search === undefined) throw new Error('missing');
  const got = await leads.search(callContext(http, cache), SearchQuery.parse(query));
  return { got, sent };
}
const idsOf = ({ got }: Awaited<ReturnType<typeof searched>>) => got.ok && got.value.items.map(({ id }) => id);
const cursorOf = ({ got }: Awaited<ReturnType<typeof searched>>) => (got.ok ? got.value.nextCursor : undefined);

describe('lead search by the person', () => {
  it.each([
    { field: 'email', value: 'ADA@example.com' },
    { field: 'phone', value: '+1 (555) 0100' },
  ])('finds the contacts with the $field, then the leads they are the primary contact of', async (query) => {
    const found = await searched(query, [
      page([ada, grace]),
      page([lead('41')]),
      batch(primary('41', '31')),
      batch(ada),
    ]);
    expect(idsOf(found)).toEqual(['41']);
    expect(cursorOf(found)).toBeUndefined();
    expect(found.sent.slice(0, 2).map(({ url, operation }) => [url, operation])).toEqual([
      [contactsUrl, 'contact.search'],
      [leadsUrl, 'lead.search'],
    ]);
    // Grace has another address and no number, so only Ada's leads are asked for.
    expect(found.sent[1]?.body).toMatchObject({
      value: {
        filterGroups: [{ filters: [{ propertyName: 'hs_primary_contact_id', operator: 'IN', values: ['31'] }] }],
      },
    });
  });

  it('asks for no leads when no contact is found', async () => {
    const found = await searched({ field: 'email', value: 'ada@example.com' }, [page([grace])]);
    expect(idsOf(found)).toEqual([]);
    expect(cursorOf(found)).toBeUndefined();
    expect(found.sent).toHaveLength(1);
  });

  it('leaves out a lead that has another primary contact by now', async () => {
    const answers = [page([ada]), page([lead('41')]), batch(primary('41', '32')), batch(grace)];
    expect(idsOf(await searched({ field: 'email', value: 'ada@example.com' }, answers))).toEqual([]);
  });

  it('goes through every page of leads of the contacts found, then to the next contacts', async () => {
    const query = { field: 'email', value: 'ada@example.com', pageSize: 1 };
    const linked = [batch(primary('41', '31')), batch(ada)];
    const first = await searched(query, [page([ada], '100'), page([lead('41')], '1'), ...linked]);
    const second = await searched({ ...query, cursor: cursorOf(first) }, [
      page([ada], '100'),
      page([lead('41')]),
      ...linked,
    ]);
    const third = await searched({ ...query, cursor: cursorOf(second) }, [page([])]);
    expect(first.sent[1]?.body).toMatchObject({ value: { limit: 1 } });
    expect(second.sent[0]?.body).not.toHaveProperty('value.after');
    expect(second.sent[1]?.body).toMatchObject({ value: { after: '1' } });
    expect(third.sent[0]?.body).toMatchObject({ value: { after: '100', limit: 100 } });
    expect(cursorOf(third)).toBeUndefined();
  });

  it('refuses a cursor it did not make', async () => {
    const { got, sent } = await searched({ field: 'email', value: 'ada@example.com', cursor: 'nonsense' }, []);
    expect(got.ok).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it.each([
    { failing: 'contacts', answers: [{ refused: true }] },
    { failing: 'leads', answers: [page([ada]), { refused: true }] },
  ])('returns the failure when the $failing cannot be searched', async ({ answers }) => {
    const { got } = await searched({ field: 'email', value: 'ada@example.com' }, answers);
    expect(got).toMatchObject({ ok: false, error: { code: 'response_invalid' } });
  });
});
