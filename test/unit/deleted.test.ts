import { Instant, type RemoteId } from '@gimble/core';
import { describe, expect, it } from 'vitest';
import { organizations } from '../../src/organization.js';
import { contacts } from '../../src/contact.js';
import { deals } from '../../src/deal.js';
import { tasks } from '../../src/task.js';
import { callContext, fakeHttp } from './http.js';

const since = '2026-03-01T00:00:00.000Z';
const next = (after: string) => ({ paging: { next: { after } } });
const archived = (id: string, archivedAt?: string) => ({
  id,
  properties: {},
  archived: true,
  ...(archivedAt === undefined ? {} : { archivedAt }),
});
const merger = (id: string, ids: string | null) => ({
  id,
  properties: { hs_merged_object_ids: ids },
  updatedAt: '2026-03-02T10:00:00Z',
});

type Listed = Partial<Pick<typeof organizations, 'listDeleted'>>;

/** Reads every page, from a CRM that answers with `bodies`. */
async function everyPage({ listDeleted }: Listed, bodies: readonly object[]) {
  if (listDeleted === undefined) throw new Error('missing');
  const { http, sent } = fakeHttp(bodies);
  const items: { readonly id: RemoteId }[] = [];
  let cursor: string | undefined;
  do {
    const got = await listDeleted(callContext(http), {
      since: Instant.parse(since),
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (!got.ok) return { sent, items, code: got.error.code };
    items.push(...got.value.items);
    cursor = got.value.nextCursor;
  } while (cursor !== undefined);
  return { sent, items };
}

describe('listDeleted', () => {
  it('reads archived records 100 at a time and keeps those deleted at or after the time asked for', async () => {
    const results = [
      archived('1', '2026-02-28T23:59:59.999Z'),
      archived('2', since),
      archived('3', '2026-03-02T10:00:00Z'),
    ];
    const { sent, items } = await everyPage(tasks, [{ results }]);
    expect(sent.map(({ query }) => query)).toEqual([{ archived: 'true', limit: '100', properties: 'hs_object_id' }]);
    expect(sent[0]?.operation).toBe('task.list_deleted');
    expect(items).toEqual([
      { id: '2', deletedAt: since },
      { id: '3', deletedAt: '2026-03-02T10:00:00.000Z' },
    ]);
  });

  it('keeps a record whose time of deletion HubSpot does not give, without a time', async () => {
    const { items } = await everyPage(tasks, [{ results: [archived('4'), archived('5', 'not a time')] }]);
    expect(items).toEqual([{ id: '4' }, { id: '5' }]);
  });

  it('goes on after a page of which no record is kept', async () => {
    const old = { results: [archived('1', '2026-01-01T00:00:00Z')], ...next('200') };
    const { sent, items } = await everyPage(tasks, [old, { results: [archived('6')] }]);
    expect(sent[1]?.query).toMatchObject({ after: '200' });
    expect(items).toEqual([{ id: '6' }]);
  });

  it('returns a page HubSpot answers with a body it cannot read as a failure', async () => {
    expect((await everyPage(tasks, [{ unexpected: true }])).code).toBe('response_invalid');
  });

  it.each([
    ['companies', organizations, 'hs_lastmodifieddate'],
    ['contacts', contacts, 'lastmodifieddate'],
    ['deals', deals, 'hs_lastmodifieddate'],
  ])('gives the ids of %s that were merged, after the archived ones', async (_, handler, modified) => {
    const { sent, items } = await everyPage(handler, [{ results: [archived('4')] }, { results: [merger('9', '7;8')] }]);
    expect(sent[1]?.body).toMatchObject({
      value: {
        filterGroups: [
          {
            filters: [
              { propertyName: modified, operator: 'GTE', value: String(Date.parse(since)) },
              { propertyName: 'hs_merged_object_ids', operator: 'HAS_PROPERTY' },
            ],
          },
        ],
        properties: ['hs_merged_object_ids'],
      },
    });
    expect(items).toEqual([{ id: '4' }, { id: '7', mergedInto: '9' }, { id: '8', mergedInto: '9' }]);
  });

  it('reads every page of merged records, and leaves out a record that kept its id in a merge', async () => {
    const pages = [
      { results: [merger('9', '9;8')], ...next('200') },
      { results: [merger('6', null), merger('5', '4')] },
    ];
    const { sent, items } = await everyPage(organizations, [{ results: [] }, ...pages]);
    expect(sent[2]?.body).toMatchObject({ value: { after: '200' } });
    expect(items).toEqual([
      { id: '8', mergedInto: '9' },
      { id: '4', mergedInto: '5' },
    ]);
  });

  it('gives a failure to search for merged records', async () => {
    expect((await everyPage(organizations, [{ results: [] }, { unexpected: true }])).code).toBe('response_invalid');
  });

  it('refuses a cursor it did not make and sends nothing', async () => {
    const { http, sent } = fakeHttp([]);
    const got = await organizations.listDeleted(callContext(http), { since: Instant.parse(since), cursor: 'junk' });
    expect([got.ok, sent]).toEqual([false, []]);
  });
});
