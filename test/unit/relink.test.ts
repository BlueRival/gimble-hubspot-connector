import {
  OrganizationCreate,
  OrganizationUpdate,
  ContactCreate,
  ContactUpdate,
  DealUpdate,
  LoggedEmailUpdate,
  MeetingUpdate,
  NoteUpdate,
  RemoteId,
} from '@gimble/core';
import { fail, type HttpRequest } from '@gimble/core/connector';
import { describe, expect, it } from 'vitest';
import { organizations } from '../../src/organization.js';
import { contacts } from '../../src/contact.js';
import { deals } from '../../src/deal.js';
import { emails } from '../../src/email.js';
import { meetings } from '../../src/meeting.js';
import { notes } from '../../src/note.js';
import { callContext, fakeHttp } from './http.js';

const id = RemoteId.parse('901');
const record = { id: '901', properties: {}, createdAt: '2026-01-02T03:04:05Z', updatedAt: '2026-01-02T03:04:05Z' };
const type = (typeId: number, category = 'HUBSPOT_DEFINED') => ({ category, typeId, label: null });
const to = (toObjectId: string, ...associationTypes: object[]) => ({ toObjectId, associationTypes });
const linked = (...found: object[]) => ({ results: [{ from: { id: '901' }, to: found }] });
const done = { status: 'COMPLETE', results: [] };
const nothing = { results: [] };
const sentTo = (sent: readonly HttpRequest[]) =>
  sent.map(({ method, url, body }) => {
    const path = url.replace('https://api.hubapi.com/crm/', '').replace('2026-09/', '');
    return [`${method} ${path}`, body?.kind === 'json' ? body.value : undefined];
  });
const one = (target: string, ...types: (readonly [number, string?])[]) => ({
  inputs: [
    {
      from: { id: '901' },
      to: { id: target },
      types: types.map(([associationTypeId, associationCategory = 'HUBSPOT_DEFINED']) => ({
        associationCategory,
        associationTypeId,
      })),
    },
  ],
});

describe('changing the primary organization', () => {
  const change = async (organizationId: string | undefined, answers: readonly object[]) => {
    const { http, sent } = fakeHttp([record, ...answers]);
    const edit =
      organizationId === undefined
        ? { changes: ContactUpdate.parse({}), options: { clear: ['organizationId'] } }
        : { changes: ContactUpdate.parse({ organizationId }), options: {} };
    return { got: await contacts.update(callContext(http), id, edit), sent: sentTo(sent) };
  };

  it('takes the mark from the old one, which stays linked, and keeps the labels of the new one', async () => {
    const found = linked(to('1', type(1), type(279)), to('2', type(279), type(36, 'USER_DEFINED')));
    const { got, sent } = await change('2', [found, done, done, record, linked(to('2', type(1)))]);
    expect(got).toMatchObject({ ok: true, value: { organizationId: '2' } });
    expect(sent.slice(0, 5)).toEqual([
      ['GET objects/contacts/901', undefined],
      ['POST associations/contacts/companies/batch/read', { inputs: [{ id: '901' }] }],
      ['POST associations/contacts/companies/batch/labels/archive', one('1', [1])],
      ['POST associations/contacts/companies/batch/create', one('2', [279], [36, 'USER_DEFINED'], [1])],
      ['GET objects/contacts/901', undefined],
    ]);
  });

  it('links an organization that was not linked, and changes nothing when it is the primary one already', async () => {
    const fresh = await change('2', [nothing, done, record, linked(to('2', type(1)))]);
    expect(fresh.sent[2]).toEqual(['POST associations/contacts/companies/batch/create', one('2', [1])]);
    const same = await change('2', [linked(to('2', type(1))), record, linked(to('2', type(1)))]);
    expect(same.sent.map(([request]) => request)).not.toContain('POST associations/contacts/companies/batch/create');
  });

  it('unlinks the only organization when it is cleared, because HubSpot would mark it again', async () => {
    const { sent } = await change(undefined, [linked(to('1', type(1), type(279))), done, record, nothing]);
    const unlink = { inputs: [{ from: { id: '901' }, to: [{ id: '1' }] }] };
    expect(sent[2]).toEqual(['POST associations/contacts/companies/batch/archive', unlink]);
  });

  it('only takes the mark away when the organization is cleared and others stay', async () => {
    const two = linked(to('1', type(1)), to('2', type(279)));
    const { got, sent } = await change(undefined, [two, done, record, nothing]);
    expect(sent[2]).toEqual(['POST associations/contacts/companies/batch/labels/archive', one('1', [1])]);
    expect(sent).toHaveLength(5);
    expect(got.ok && got.value.organizationId).toBeUndefined();
  });

  it('says which part was refused when HubSpot answers with errors', async () => {
    const { got } = await change('2', [nothing, { status: 'COMPLETE', results: [], errors: [{ message: 'no' }] }]);
    expect(got).toMatchObject({
      ok: false,
      error: { code: 'validation_failed', issues: [{ path: 'organizationId' }] },
    });
  });

  it.each([1, 2, 3])('stops at a failed request (%i)', async (at) => {
    const answers: object[] = [linked(to('1', type(1))), done, done, record, nothing];
    const got = await change('2', answers.with(at - 1, { results: 1, errors: 1 }));
    // The answer to an archive has no body that matters.
    expect(got.got.ok).toBe(at === 2);
  });

  it('sets the organization of a new contact', async () => {
    const { http, sent } = fakeHttp([record]);
    const got = await contacts.create(callContext(http), ContactCreate.parse({ lastName: 'A', organizationId: '2' }));
    expect(got).toMatchObject({ ok: true, value: { organizationId: '2' } });
    expect(sentTo(sent)[0]?.[1]).toMatchObject({ associations: [{ to: { id: '2' } }] });
  });
});

describe('changing every link', () => {
  it('adds the contacts a deal lacks, then removes the others, and leaves the rest', async () => {
    const found = linked(to('1', type(3)), to('2', type(3), type(40, 'USER_DEFINED')));
    const { http, sent } = fakeHttp([record, found, done, done, record, nothing, nothing, { results: [] }]);
    const changes = DealUpdate.parse({ contactIds: ['2', '3'] });
    expect((await deals.update(callContext(http), id, { changes, options: {} })).ok).toBe(true);
    expect(sentTo(sent).slice(2, 4)).toEqual([
      ['POST associations/deals/contacts/batch/create', one('3', [3])],
      ['POST associations/deals/contacts/batch/archive', { inputs: [{ from: { id: '901' }, to: [{ id: '1' }] }] }],
    ]);
  });

  it('sends the fields first, and links a note to exactly the records given', async () => {
    const { http, sent } = fakeHttp([record, linked(to('1', type(202))), done, nothing, done, nothing, nothing]);
    const links = [{ objectType: 'organization', id: '5' }];
    await notes.update?.(callContext(http), id, { changes: NoteUpdate.parse({ body: 'x', links }), options: {} });
    expect(sentTo(sent).slice(0, 5)).toEqual([
      ['PATCH objects/notes/901', { properties: { hs_note_body: 'x' } }],
      ['POST associations/0-46/0-1/batch/read', { inputs: [{ id: '901' }] }],
      ['POST associations/0-46/0-1/batch/archive', { inputs: [{ from: { id: '901' }, to: [{ id: '1' }] }] }],
      ['POST associations/0-46/0-2/batch/read', { inputs: [{ id: '901' }] }],
      ['POST associations/0-46/0-2/batch/create', one('5', [190])],
    ]);
  });

  it('removes nothing when a new link is refused', async () => {
    const { http, sent } = fakeHttp([record, linked(to('1', type(3))), { results: [], errors: [{ message: 'no' }] }]);
    const changes = DealUpdate.parse({ contactIds: ['3'] });
    const got = await deals.update(callContext(http), id, { changes, options: {} });
    expect(got).toMatchObject({ ok: false, error: { code: 'validation_failed', issues: [{ path: 'contactIds' }] } });
    expect(sent).toHaveLength(3);
  });

  it('removes every contact when they are cleared', async () => {
    const { http, sent } = fakeHttp([record, linked(to('1', type(3))), done, record, nothing, nothing, nothing]);
    await deals.update(callContext(http), id, { changes: {}, options: { clear: ['contactIds'] } });
    expect(sentTo(sent)[2]?.[0]).toBe('POST associations/deals/contacts/batch/archive');
  });

  it('gives the refusal to read links to an object that every account has', async () => {
    const { http } = fakeHttp([record]);
    const refusal = fail('permission_denied', 'No.', { retryable: false });
    const json: typeof http.json = async (request, schema, classifier) =>
      request.url.includes('/0-1/') ? refusal : http.json(request, schema, classifier);
    const changes = NoteUpdate.parse({ links: [{ objectType: 'organization', id: '5' }] });
    expect(await notes.update?.(callContext({ ...http, json }), id, { changes, options: {} })).toEqual(refusal);
  });

  it.each([
    ['5', 'organization', 'permission_denied', true],
    ['5', 'lead', 'permission_denied', false],
    ['5', 'organization', 'unavailable', false],
  ] as const)('to %s, a %s, when the links to leads give %s', async (...[to, objectType, code, ok]) => {
    const { http } = fakeHttp([record, nothing, nothing, done, nothing, record, nothing, nothing, nothing, nothing]);
    const refusal = fail(code, 'No.', { retryable: false });
    let asked = 0;
    const json: typeof http.json = async (request, schema, classifier) => {
      if (request.url.includes('/0-136/') && (asked += 1) === 1) return refusal;
      return http.json(request, schema, classifier);
    };
    const changes = NoteUpdate.parse({ links: [{ objectType, id: to }] });
    const got = await notes.update?.(callContext({ ...http, json }), id, { changes, options: {} });
    expect(got?.ok).toBe(ok);
  });

  it('sends nothing when a link cannot be made', async () => {
    const { http, sent } = fakeHttp([]);
    const changes = LoggedEmailUpdate.parse({ links: [{ objectType: 'task', id: '5' }] });
    const got = await emails.update?.(callContext(http), id, { changes, options: {} });
    expect(got).toMatchObject({ ok: false, error: { code: 'validation_failed', issues: [{ path: 'links.0' }] } });
    expect(sent).toEqual([]);
  });
});

describe('the attendees of a meeting', () => {
  const change = async (changes: object, answers: readonly object[]) => {
    const { http, sent } = fakeHttp([record, ...answers, record, nothing, nothing, nothing, nothing]);
    const edit = { changes: MeetingUpdate.parse(changes), options: {} };
    const got = await meetings.update?.(callContext(http), id, edit);
    return { got, sent: sentTo(sent).slice(0, answers.length + 1) };
  };
  const attendees = [{ ref: { objectType: 'user', id: '77' } }, { ref: { objectType: 'contact', id: '2' } }];

  it('replace the linked contacts when they are given alone, and leave the other links', async () => {
    const { got, sent } = await change({ attendees }, [linked(to('1', type(200))), done, done]);
    expect(got?.ok).toBe(true);
    expect(sent).toEqual([
      ['PATCH objects/meetings/901', { properties: { hs_attendee_owner_ids: '77' } }],
      ['POST associations/0-47/0-1/batch/read', { inputs: [{ id: '901' }] }],
      ['POST associations/0-47/0-1/batch/create', one('2', [200])],
      ['POST associations/0-47/0-1/batch/archive', { inputs: [{ from: { id: '901' }, to: [{ id: '1' }] }] }],
    ]);
  });

  it('are linked together with the links when both are given', async () => {
    const links = [{ objectType: 'contact', id: '1' }];
    const { sent } = await change({ attendees, links }, [linked(to('1', type(200))), done, nothing, nothing, nothing]);
    expect(sent.slice(2).map(([call]) => call)).toEqual([
      'POST associations/0-47/0-1/batch/create',
      'POST associations/0-47/0-2/batch/read',
      'POST associations/0-47/0-3/batch/read',
      'POST associations/0-47/0-136/batch/read',
    ]);
  });

  it('change nothing when one of them cannot be written', async () => {
    const { http, sent } = fakeHttp([]);
    const changes = MeetingUpdate.parse({ attendees: [{ email: 'guest@example.com' }] });
    const got = await meetings.update?.(callContext(http), id, { changes, options: {} });
    expect(got).toMatchObject({ ok: false, error: { issues: [{ path: 'attendees.0' }] } });
    expect(sent).toEqual([]);
  });
});

describe('the parent of an organization', () => {
  it('is set on a new organization, which does not show it yet', async () => {
    const { http, sent } = fakeHttp([record, record]);
    const got = await organizations.create(
      callContext(http),
      OrganizationCreate.parse({ name: 'A', parentOrganizationId: '2' }),
    );
    expect(got).toMatchObject({ ok: true, value: { parentOrganizationId: '2' } });
    expect(sent[0]?.body).toHaveProperty('value.associations.0.types.0.associationTypeId', 14);
    await organizations.create(callContext(http), OrganizationCreate.parse({ name: 'A' }));
    expect(sent[1]?.body).not.toHaveProperty('value.associations');
  });

  it('is changed through its association, and given back as written', async () => {
    const stale = { ...record, properties: { name: 'A', hs_parent_company_id: '1' } };
    const { http, sent } = fakeHttp([stale, linked(to('1', type(14))), done, done, stale]);
    const changes = OrganizationUpdate.parse({ parentOrganizationId: '2' });
    const got = await organizations.update(callContext(http), id, { changes, options: {} });
    expect(got).toMatchObject({ ok: true, value: { parentOrganizationId: '2' } });
    expect(sentTo(sent)[3]).toEqual(['POST associations/companies/companies/batch/create', one('2', [14])]);
  });

  it('is cleared without writing the property that shows it', async () => {
    const shown = { ...record, properties: { name: 'A', hs_parent_company_id: '1' } };
    const { http, sent } = fakeHttp([shown, linked(to('1', type(14))), done, shown]);
    const edit = { changes: OrganizationUpdate.parse({}), options: { clear: ['parentOrganizationId'] } };
    const got = await organizations.update(callContext(http), id, edit);
    expect(got.ok && 'parentOrganizationId' in got.value).toBe(false);
    expect(sentTo(sent)[0]).toEqual(['GET objects/companies/901', undefined]);
  });
});
