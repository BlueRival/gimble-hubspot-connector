import { FieldDefinition, ListQuery, RemoteId } from '@gimble/core';
import { type CallContext, fail, type HttpClient, TenantSettings } from '@gimble/core/connector';
import { describe, expect, it } from 'vitest';
import { organizations } from '../../src/organization.js';
import { callContext, fakeHttp } from './http.js';

const field = (key: string) => ({ objectType: 'organization', key, label: key, type: 'text', required: false });
const many = Array.from({ length: 600 }, (_, index) =>
  FieldDefinition.parse({ ...field(`a_custom_field_of_the_account_${index}`), custom: true, readOnly: false }),
);
const url = 'https://api.hubapi.com/crm/objects/2026-09/companies';
const at = (http: HttpClient): CallContext => ({
  ...callContext(http),
  fields: {
    definitions: async () => Promise.resolve({ ok: true, value: many }),
    settings: async () => Promise.resolve({ ok: true, value: TenantSettings.parse({}) }),
  },
});
const bare = (id: string) => ({ id, properties: {} });
const full = (id: string) => ({ id, properties: { name: `Organization ${id}` } });
const everything = ListQuery.parse({});

describe('an account with more fields than an address can name', () => {
  it('lists the records, then reads their fields in one batch, and keeps the order and the cursor', async () => {
    const page = { results: [bare('1'), bare('2')], paging: { next: { after: 'c2' } } };
    const { http, sent } = fakeHttp([page, { results: [full('2'), full('1')] }]);
    const got = await organizations.list(at(http), everything);
    expect(sent.slice(0, 2)).toMatchObject([
      { method: 'GET', url, query: { limit: '100' } },
      { method: 'POST', url: `${url}/batch/read`, body: { value: { inputs: [{ id: '1' }, { id: '2' }] } } },
    ]);
    expect(sent[0]?.query).not.toHaveProperty('properties');
    expect(sent[1]?.body).toMatchObject({ value: { properties: many.map(({ key }) => key) } });
    const items = [{ name: 'Organization 1' }, { name: 'Organization 2' }];
    expect(got).toMatchObject({ ok: true, value: { items, nextCursor: 'c2' } });
  });

  it('sends no batch for an empty page', async () => {
    const { http, sent } = fakeHttp([{ results: [] }]);
    expect(await organizations.list(at(http), everything)).toEqual({ ok: true, value: { items: [] } });
    expect(sent).toHaveLength(1);
  });

  it('gets one record, under the id that HubSpot answers for a merged one', async () => {
    const { http, sent } = fakeHttp([bare('9'), { results: [full('9')] }]);
    expect(await organizations.get(at(http), RemoteId.parse('5'), {})).toMatchObject({ value: { id: '9' } });
    expect(sent[1]?.body).toMatchObject({ value: { inputs: [{ id: '9' }] } });
  });

  it('reports a record that is gone before its fields are read as not found', async () => {
    const { http } = fakeHttp([bare('9'), { results: [] }]);
    const got = await organizations.get(at(http), RemoteId.parse('9'), {});
    expect(got.ok || got.error.code).toBe('not_found');
  });

  it('passes on a refusal of the batch', async () => {
    const refused = fail('unavailable', 'Down.');
    const { http } = fakeHttp([{ results: [bare('1')] }, bare('1')]);
    const half: HttpClient = {
      ...http,
      json: async (request, ...rest) => (request.method === 'POST' ? refused : http.json(request, ...rest)),
    };
    expect(await organizations.list(at(half), everything)).toEqual(refused);
    expect(await organizations.get(at(half), RemoteId.parse('1'), {})).toEqual(refused);
  });
});
