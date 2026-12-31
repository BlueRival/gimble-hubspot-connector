import {
  OrganizationCreate,
  OrganizationUpdate,
  ContactCreate,
  ContactUpdate,
  FieldDefinition,
  ListQuery,
  NoteCreate,
  RemoteId,
  SearchQuery,
} from '@gimble/core';
import {
  type CallContext,
  Credentials,
  fail,
  type FieldCache,
  type HttpClient,
  TenantSettings,
  TenantSummary,
} from '@gimble/core/connector';
import { describe, expect, it } from 'vitest';
import { organizations } from '../../src/organization.js';
import { contacts, leadContacts } from '../../src/contact.js';
import { fields } from '../../src/fields.js';
import { notes } from '../../src/note.js';
import { authContext, fakeHttp } from './http.js';

const definitions = [
  FieldDefinition.parse({
    objectType: 'organization',
    key: 'name',
    label: 'Name',
    type: 'text',
    custom: false,
    required: false,
    readOnly: false,
    unifiedField: 'name',
  }),
  FieldDefinition.parse({
    objectType: 'organization',
    key: 'tier_note',
    label: 'Tier note',
    type: 'text',
    custom: true,
    required: false,
    readOnly: false,
  }),
];
const settings = TenantSettings.parse({ defaultCurrency: 'USD' });
const cache: FieldCache = {
  definitions: async () => ({ ok: true, value: definitions }),
  settings: async () => ({ ok: true, value: settings }),
};
const refused = fail('permission_denied', 'No access.');

function context(http: HttpClient, fieldCache: FieldCache = cache): CallContext {
  return {
    ...authContext(http),
    tenant: TenantSummary.parse({ tenantId: '7', attributes: {} }),
    credentials: Credentials.parse({ kind: 'api_key', apiKey: 'key-1', attributes: {} }),
    fields: fieldCache,
  };
}

const record = { id: '12', properties: { name: 'Example Ltd' }, createdAt: '2026-01-02T03:04:05Z' };
const id = RemoteId.parse('12');

function handlers() {
  const { list, get, create, update, search } = organizations;
  if (search === undefined) throw new Error('missing');
  return { list, get, create, update, search };
}

const named = (name: string, domain?: string) => ({
  id: '12',
  properties: { name, ...(domain === undefined ? {} : { domain }) },
});
const filtering = (...filters: readonly object[]) => ({ value: { filterGroups: [{ filters }] } });

describe('organization handlers', () => {
  it('returns a failure to load the field definitions and sends nothing', async () => {
    const { http, sent } = fakeHttp([]);
    const got = await handlers().list(
      context(http, { ...cache, definitions: async () => refused }),
      ListQuery.parse({}),
    );
    expect([got, sent]).toEqual([refused, []]);
  });

  it('returns a failure to load the settings and sends nothing', async () => {
    const { http, sent } = fakeHttp([]);
    const got = await handlers().get(context(http, { ...cache, settings: async () => refused }), id, {});
    expect([got, sent]).toEqual([refused, []]);
  });

  it('refuses a write HubSpot cannot store and sends nothing', async () => {
    const { http, sent } = fakeHttp([]);
    const changes = OrganizationCreate.parse({ name: 'Example Ltd', annualRevenue: { amount: '10', currency: 'EUR' } });
    const got = await handlers().create(context(http), changes);
    expect([got.ok, sent]).toEqual([false, []]);
  });

  it('lists 100 at a time when no page size is given, and never more', async () => {
    const { http, sent } = fakeHttp([{ results: [record] }, { results: [] }]);
    const first = await handlers().list(context(http), ListQuery.parse({}));
    await handlers().list(context(http), ListQuery.parse({ pageSize: 500 }));
    expect(sent.map(({ query }) => query?.['limit'])).toEqual(['100', '100']);
    expect(first).toMatchObject({ ok: true, value: { items: [{ name: 'Example Ltd' }] } });
    expect(first.ok && 'nextCursor' in first.value).toBe(false);
  });

  it('asks for the unified properties and only the custom fields wanted', async () => {
    const { http, sent } = fakeHttp([record, record]);
    await handlers().get(context(http), id, { fields: [] });
    await handlers().get(context(http), id, {});
    expect(sent.map(({ query }) => query?.['properties'])).toEqual(['name', 'name,tier_note']);
  });

  it('updates without clearing anything when no field is cleared', async () => {
    const { http, sent } = fakeHttp([record]);
    await handlers().update(context(http), id, {
      changes: OrganizationUpdate.parse({ website: 'https://example.com' }),
      options: {},
    });
    expect(sent[0]?.body).toEqual({ kind: 'json', value: { properties: { website: 'https://example.com' } } });
  });
});

describe('organization search', () => {
  it('asks HubSpot for the name and keeps only exact matches after trimming', async () => {
    const results = [named('Example Ltd'), named('example ltd'), named(' Example Ltd '), { id: '13', properties: {} }];
    const { http, sent } = fakeHttp([{ results }]);
    const got = await handlers().search(context(http), SearchQuery.parse({ field: 'name', value: ' Example Ltd ' }));
    expect(sent[0]?.body).toMatchObject(filtering({ propertyName: 'name', operator: 'EQ', value: 'Example Ltd' }));
    expect(got.ok && got.value.items.map(({ name }) => name)).toEqual(['Example Ltd', ' Example Ltd ']);
  });

  it('asks for the domain with and without www, and keeps only the same domain', async () => {
    const results = [named('A', 'example.com'), named('B', 'WWW.Example.com'), named('C', 'example.org'), named('D')];
    const { http, sent } = fakeHttp([{ results }]);
    const got = await handlers().search(
      context(http),
      SearchQuery.parse({ field: 'domain', value: 'https://www.Example.com/about' }),
    );
    expect(sent[0]?.body).toMatchObject(
      filtering({ propertyName: 'domain', operator: 'IN', values: ['example.com', 'www.example.com'] }),
    );
    expect(got.ok && got.value.items.map(({ name }) => name)).toEqual(['A', 'B']);
  });

  it('searches 200 at a time at most, continues from the cursor, and returns the next one', async () => {
    const { http, sent } = fakeHttp([{ results: [], paging: { next: { after: '400' } } }, { results: [] }]);
    const first = await handlers().search(
      context(http),
      SearchQuery.parse({ field: 'name', value: 'A', cursor: '200' }),
    );
    await handlers().search(context(http), SearchQuery.parse({ field: 'name', value: 'A', pageSize: 5 }));
    expect(sent.map(({ method, url }) => `${method} ${url}`)).toEqual([
      'POST https://api.hubapi.com/crm/objects/2026-09/companies/search',
      'POST https://api.hubapi.com/crm/objects/2026-09/companies/search',
    ]);
    expect(sent.map(({ body }) => body)).toMatchObject([
      { value: { limit: 200, after: '200', properties: ['name', 'tier_note'] } },
      { value: { limit: 5 } },
    ]);
    expect(first).toMatchObject({ ok: true, value: { nextCursor: '400' } });
  });

  it('returns a search HubSpot answers with a body it cannot read as a failure', async () => {
    const { http } = fakeHttp([{ unexpected: true }, { unexpected: true }]);
    const found = await handlers().search(context(http), SearchQuery.parse({ field: 'name', value: 'A' }));
    const changed = await handlers().list(context(http), ListQuery.parse({ modifiedSince: '2026-02-01T00:00:00Z' }));
    expect([found.ok || found.error.code, changed.ok || changed.error.code]).toEqual([
      'response_invalid',
      'response_invalid',
    ]);
  });
});

describe('contact search', () => {
  it('asks HubSpot for the email in lower case and keeps only the same address', async () => {
    const found = (email?: string) => ({
      id: '31',
      properties: { firstname: 'Ada', ...(email === undefined ? {} : { email }) },
    });
    const other = {
      id: '32',
      properties: { email: 'a@example.com', hs_additional_emails: 'b@example.com;ada@example.com' },
    };
    const results = [found('ada@example.com'), found('ADA@Example.com'), found('ada@example.com.au'), found(), other];
    const { http, sent } = fakeHttp([{ results }, { results: [] }]);
    const { search } = contacts;
    const got = await search?.(context(http), SearchQuery.parse({ field: 'email', value: ' Ada@Example.com ' }));
    expect(sent[0]?.body).toMatchObject(filtering({ propertyName: 'email', operator: 'EQ', value: 'ada@example.com' }));
    expect(got?.ok && got.value.items.flatMap(({ emails }) => emails.map(({ address }) => address))).toEqual([
      'ada@example.com',
      'ADA@Example.com',
      'a@example.com',
      'b@example.com',
      'ada@example.com',
    ]);
  });

  it('asks for the phone number with and without its country code, and keeps only the same digits', async () => {
    const found = (properties: object) => ({ id: '31', properties });
    const same = [found({ phone: '+1 (212) 555-0142' }), found({ mobilephone: '12125550142', phone: '555-0143' })];
    const { http, sent } = fakeHttp([
      { results: [...same, found({ phone: '212 555 0142' }), found({})] },
      { results: [] },
    ]);
    const value = '+1 212.555.0142';
    const got = await contacts.search?.(context(http), SearchQuery.parse({ field: 'phone', value }));
    const names = ['phone', 'mobile', 'international_phone', 'international_mobile'];
    const equal = (name: string) => ({
      filters: [{ propertyName: `hs_searchable_calculated_${name}_number`, operator: 'EQ', value: '12125550142' }],
    });
    expect(sent[0]?.body).toMatchObject({ value: { filterGroups: names.map(equal) } });
    expect(got?.ok && got.value.items).toHaveLength(2);
  });

  it('finds a contact by exactly its full name, wherever the name is cut into a first and a last name', async () => {
    const at = (contactId: string, firstname: string, lastname?: string) => ({
      id: contactId,
      properties: { firstname, ...(lastname === undefined ? {} : { lastname }) },
    });
    const results = [at('31', 'Ada Maria', 'Example'), at('32', 'Ada', 'Maria example'), at('33', 'Ada Maria Example')];
    const { http, sent } = fakeHttp([{ results }, { results: [] }]);
    const query = SearchQuery.parse({ field: 'name', value: ' Ada Maria Example ' });
    const got = await contacts.search?.(context(http), query);
    const whole = (propertyName: string) => ({
      filters: [{ propertyName, operator: 'EQ', value: 'Ada Maria Example' }],
    });
    const cut = [
      { propertyName: 'firstname', operator: 'IN', values: ['ada', 'ada maria'] },
      { propertyName: 'lastname', operator: 'IN', values: ['maria example', 'example'] },
    ];
    const filterGroups = [{ filters: cut }, whole('firstname'), whole('lastname'), whole('email')];
    expect(sent[0]?.body).toMatchObject({ value: { filterGroups } });
    expect(got?.ok && got.value.items.map(({ id }) => id)).toEqual(['31', '33']);
  });

  it('finds a contact by a name of one word, or by its address when it has no name', async () => {
    const { http, sent } = fakeHttp([
      { results: [{ id: '31', properties: { email: 'ada@example.com' } }] },
      { results: [] },
    ]);
    const query = SearchQuery.parse({ field: 'name', value: 'ada@example.com' });
    const got = await contacts.search?.(context(http), query);
    expect(JSON.stringify(sent[0]?.body)).not.toContain('"IN"');
    expect(got?.ok && got.value.items).toHaveLength(1);
  });

  it('asks for a phone number without the zeros at its start, which HubSpot leaves out', async () => {
    const { http, sent } = fakeHttp([
      { results: [{ id: '31', properties: { phone: '020 7946 0958' } }] },
      { results: [] },
    ]);
    const got = await contacts.search?.(context(http), SearchQuery.parse({ field: 'phone', value: '(020) 79460958' }));
    expect(JSON.stringify(sent[0]?.body)).toContain('"value":"2079460958"');
    expect(got?.ok && got.value.items).toHaveLength(1);
  });
});

describe('contact emails', () => {
  const empty = ContactUpdate.parse({ emails: [], title: 'Engineer' });
  const contactId = RemoteId.parse('31');

  it.each([
    ['a contact', contacts],
    ['the contact of a lead', leadContacts],
  ])('of %s are emptied in two writes, because HubSpot wants the additional ones gone first', async (_, handler) => {
    const { http, sent } = fakeHttp([
      { id: '31', properties: {} },
      { id: '31', properties: {} },
    ]);
    await handler.update(context(http), contactId, { changes: empty, options: {} });
    expect(sent.slice(0, 2)).toMatchObject([
      { method: 'PATCH', operation: 'contact.update', body: { value: { properties: { hs_additional_emails: '' } } } },
      {
        method: 'PATCH',
        operation: 'contact.update',
        body: { value: { properties: { email: '', jobtitle: 'Engineer' } } },
      },
    ]);
  });

  it('stay as they are when the first of the two writes fails', async () => {
    const { http, sent } = fakeHttp([{ unexpected: true }]);
    const got = await contacts.update(context(http), contactId, { changes: empty, options: {} });
    expect([got.ok, sent.length]).toEqual([false, 1]);
  });
});

describe('contact organizations', () => {
  const person = { id: '31', properties: { firstname: 'Ada' } };
  const primaryOf = (from: string, to: string) => ({
    from: { id: from },
    to: [{ toObjectId: to, associationTypes: [{ category: 'HUBSPOT_DEFINED', typeId: 1 }] }],
  });
  const batch = (...results: readonly object[]) => ({ status: 'COMPLETE', results });
  const contactHandlers = () => contacts;
  // Answers the requests of one operation with a refusal, and every other request from `bodies`.
  const refusing = (operation: string, bodies: readonly object[]) => {
    const { http } = fakeHttp(bodies);
    const json: HttpClient['json'] = async (request, schema, classify) =>
      request.operation === operation ? refused : http.json(request, schema, classify);
    return context({ ...http, json });
  };

  it('sets organizationId on a contact read by id to its primary organization', async () => {
    const { http, sent } = fakeHttp([person, batch(primaryOf('31', '6'))]);
    const got = await contactHandlers().get(context(http), RemoteId.parse('31'), { fields: [] });
    expect(sent[1]?.body).toEqual({ kind: 'json', value: { inputs: [{ id: '31' }] } });
    expect(got.ok && got.value.organizationId).toBe('6');
  });

  it('reads the organizations of a page in one request, and leaves organizationId out without a primary', async () => {
    const results = [person, { ...person, id: '32' }];
    const { http, sent } = fakeHttp([{ results }, batch(primaryOf('32', '7'))]);
    const got = await contactHandlers().list(context(http), ListQuery.parse({}));
    expect(sent.length).toBe(2);
    expect(got.ok && got.value.items.map((contact) => contact.organizationId)).toEqual([undefined, '7']);
  });

  it('asks for no organizations when the page is empty', async () => {
    const { http, sent } = fakeHttp([{ results: [] }]);
    await contactHandlers().list(context(http), ListQuery.parse({}));
    expect(sent.length).toBe(1);
  });

  it('returns a failure to read the organizations', async () => {
    const got = await contactHandlers().get(refusing('contact.associations', [person]), RemoteId.parse('31'), {
      fields: [],
    });
    expect(got).toEqual(refused);
  });

  it('returns a failure to read the organizations of a page', async () => {
    const got = await contactHandlers().list(
      refusing('contact.associations', [{ results: [person] }]),
      ListQuery.parse({}),
    );
    expect(got).toEqual(refused);
  });

  it('returns a refused create or update as it is', async () => {
    const made = await contactHandlers().create(
      refusing('contact.create', []),
      ContactCreate.parse({ firstName: 'Ada' }),
    );
    const id = RemoteId.parse('31');
    const edit = { changes: ContactUpdate.parse({ firstName: 'Ada' }), options: {} };
    const changed = await contactHandlers().update(refusing('contact.update', []), id, edit);
    expect([made, changed]).toEqual([refused, refused]);
  });

  it('reads no organizations for the contact a create returns', async () => {
    const { http, sent } = fakeHttp([person]);
    const got = await contactHandlers().create(context(http), ContactCreate.parse({ firstName: 'Ada' }));
    expect([got.ok, sent.length]).toEqual([true, 1]);
  });
});

describe('notes', () => {
  const note = { id: '41', properties: { hs_note_body: 'Called back.' } };
  const linked = [{ objectType: 'contact', id: '31' }] as const;
  const create = (ctx: CallContext, links: readonly object[]) => {
    if (notes.create === undefined) throw new Error('missing');
    return notes.create(ctx, NoteCreate.parse({ body: 'Called back.', links }));
  };

  it('has no search, because a note has no field to search by', () => {
    expect(notes.search).toBeUndefined();
  });

  it('returns the links a create sent, without reading them back', async () => {
    const { http, sent } = fakeHttp([note]);
    const got = await create(context(http), linked);
    expect([sent.length, got.ok && got.value.links]).toEqual([1, linked]);
  });

  it('refuses a link a HubSpot note cannot have and sends nothing', async () => {
    const { http, sent } = fakeHttp([note]);
    const got = await create(context(http), [{ objectType: 'user', id: '5' }]);
    expect([got.ok, sent]).toEqual([false, []]);
  });

  it('reads a note that links to nothing with no links', async () => {
    const empty = { status: 'COMPLETE', results: [] };
    const { http } = fakeHttp([note, empty, empty, empty, empty]);
    const got = await notes.get?.(context(http), RemoteId.parse('41'), { fields: [] });
    expect(got).toMatchObject({ ok: true, value: { body: 'Called back.', links: [] } });
  });
});

describe('a record owned by a queue', () => {
  const queues = FieldDefinition.parse({
    objectType: 'organization',
    key: 'owner_queue',
    label: 'Owner queue',
    type: 'enum',
    custom: false,
    required: false,
    readOnly: true,
    options: [{ key: '9', label: 'Inbound', active: true }],
  });
  const owned: FieldCache = { ...cache, definitions: async () => ({ ok: true, value: [...definitions, queues] }) };

  it('has no ownerId and holds the queue in its custom fields, which HubSpot is not asked for', async () => {
    const { http, sent } = fakeHttp([{ ...record, properties: { ...record.properties, hubspot_owner_id: '9' } }]);
    const got = await handlers().get(context(http, owned), id, {});
    expect(got).toMatchObject({ ok: true, value: { customFields: { owner_queue: { type: 'enum', value: '9' } } } });
    expect(got.ok && got.value.ownerId).toBeUndefined();
    expect(sent[0]?.query?.['properties']).not.toContain('owner_queue');
  });
});

describe('organization list by time of change', () => {
  const since = '2026-02-01T00:00:00.000Z';
  const sinceMs = String(Date.parse(since));
  const changed = (at: string) => ({ id: '12', properties: { name: 'A' }, updatedAt: at });

  it('searches from that instant, oldest change first, under the search rate limit', async () => {
    const { http, sent } = fakeHttp([{ results: [] }]);
    const got = await handlers().list(context(http), ListQuery.parse({ modifiedSince: since, pageSize: 1000 }));
    expect(sent[0]?.operation).toBe('organization.search');
    expect(sent[0]?.body).toEqual({
      kind: 'json',
      value: {
        filterGroups: [{ filters: [{ propertyName: 'hs_lastmodifieddate', operator: 'GTE', value: sinceMs }] }],
        sorts: [{ propertyName: 'hs_lastmodifieddate', direction: 'ASCENDING' }],
        properties: ['name', 'tier_note'],
        limit: 200,
      },
    });
    expect(got).toEqual({ ok: true, value: { items: [] } });
  });

  it('continues from the cursor it returned', async () => {
    const { http, sent } = fakeHttp([{ results: [changed(since)], paging: { next: { after: '2' } } }, { results: [] }]);
    const first = await handlers().list(context(http), ListQuery.parse({ modifiedSince: since, pageSize: 2 }));
    const cursor = first.ok ? first.value.nextCursor : undefined;
    await handlers().list(context(http), ListQuery.parse({ modifiedSince: since, pageSize: 2, cursor }));
    expect(sent.map(({ body }) => body)).toMatchObject([{ value: { limit: 2 } }, { value: { limit: 2, after: '2' } }]);
  });

  it('starts a new search from the last change before HubSpot stops at 10,000 results', async () => {
    const last = '2026-03-04T05:06:07.000Z';
    const pages = [{ results: [changed(last)], paging: { next: { after: '9900' } } }, { results: [] }];
    const { http, sent } = fakeHttp(pages);
    const first = await handlers().list(context(http), ListQuery.parse({ modifiedSince: since, pageSize: 200 }));
    const cursor = first.ok ? first.value.nextCursor : undefined;
    await handlers().list(context(http), ListQuery.parse({ modifiedSince: since, cursor }));
    const second = sent[1]?.body;
    expect(second).toMatchObject(filtering({ value: String(Date.parse(last)) }));
    expect(JSON.stringify(second)).not.toContain('after');
  });

  it('refuses a cursor it did not make and sends nothing', async () => {
    const { http, sent } = fakeHttp([]);
    const got = await handlers().list(context(http), ListQuery.parse({ modifiedSince: since, cursor: 'junk' }));
    expect([got.ok, sent]).toEqual([false, []]);
  });
});

describe('fields', () => {
  const none = { ok: true, value: { items: [] } };
  it('has no fields for users and pipelines, and asks nothing', async () => {
    const { http, sent } = fakeHttp([]);
    const got = [await fields.list(context(http), 'user'), await fields.list(context(http), 'pipeline')];
    expect([got, sent]).toEqual([[none, none], []]);
  });
  const property = (name: string) => ({
    name,
    label: name,
    type: 'string',
    fieldType: 'text',
    description: '',
    options: [],
  });
  const queue = (id: string) => ({ id, type: 'QUEUE', archived: false, firstName: `Queue ${id}` });
  const ownerPage = (results: readonly object[], after?: string) => ({
    results,
    ...(after === undefined ? {} : { paging: { next: { after } } }),
  });

  it('adds the queues of every owners page as the options of the queue field', async () => {
    const { http, sent } = fakeHttp([
      { results: [property('hubspot_owner_id')] },
      ownerPage([queue('9')], '100'),
      ownerPage([queue('11')]),
    ]);
    const got = await fields.list(context(http), 'organization');
    expect(sent.map(({ query }) => query)).toEqual([undefined, { limit: '100' }, { limit: '100', after: '100' }]);
    const options = got.ok ? got.value.items.find(({ key }) => key === 'owner_queue')?.options : [];
    expect(options?.map(({ key }) => key)).toEqual(['9', '11']);
  });

  it('adds no queue field when the account has a property of that name, and reads no owners', async () => {
    const { http, sent } = fakeHttp([{ results: [property('hubspot_owner_id'), property('owner_queue')] }]);
    const got = await fields.list(context(http), 'note');
    expect([sent.length, got.ok && got.value.items.length]).toEqual([1, 2]);
  });

  it('fails when the owners cannot be read', async () => {
    const { http } = fakeHttp([{ results: [property('hubspot_owner_id')] }, { unexpected: true }]);
    const got = await fields.list(context(http), 'contact');
    expect(got).toMatchObject({ ok: false, error: { code: 'response_invalid' } });
  });

  it('has an empty field list for users, without asking HubSpot', async () => {
    const { http, sent } = fakeHttp([]);
    const got = await fields.list(context(http), 'user');
    expect([got.ok && got.value, sent]).toEqual([{ items: [] }, []]);
  });
});
