import { LeadConvert, RemoteId } from '@gimble/core';
import { TenantSettings, type FieldCache } from '@gimble/core/connector';
import { describe, expect, it } from 'vitest';
import { convertLead } from '../../src/lead-convert.js';
import { callContext, fakeHttp } from './http.js';

const cache: FieldCache = {
  definitions: async () => ({ ok: true, value: [] }),
  settings: async () => ({ ok: true, value: TenantSettings.parse({ timeZone: 'UTC' }) }),
};
const base = 'https://api.hubapi.com/crm/';
const id = RemoteId.parse('41');
const lead = { id: '41', properties: { hs_pipeline: 'sales', hs_pipeline_stage: 'new' } };
const stage = (name: string, leadState: string, displayOrder: number) => ({
  id: name,
  label: name,
  displayOrder,
  metadata: { leadState },
  archived: name === 'gone',
});
const pipeline = (name: string, stages: readonly object[]) => ({
  id: name,
  label: name,
  displayOrder: 0,
  stages,
  archived: false,
});
const leadPipelines = {
  results: [
    pipeline('other', [stage('other-won', 'QUALIFIED', 0)]),
    pipeline('sales', [
      stage('later', 'QUALIFIED', 4),
      stage('gone', 'QUALIFIED', 1),
      stage('won', 'QUALIFIED', 3),
      stage('new', 'NEW', 0),
    ]),
  ],
};
const dealPipelines = {
  results: [
    pipeline('default', [
      {
        id: 'open',
        label: 'Open',
        displayOrder: 0,
        metadata: { isClosed: 'false', probability: '0.2' },
        archived: false,
      },
    ]),
  ],
};
const none = { status: 'COMPLETE', results: [] };
const done = { status: 'COMPLETE', results: [] };
const linked = (from: string, to: string, typeId: number) => ({
  status: 'COMPLETE',
  results: [
    {
      from: { id: from },
      to: [{ toObjectId: to, associationTypes: [{ category: 'HUBSPOT_DEFINED', typeId, label: null }] }],
    },
  ],
});
const contact = linked('41', '31', 578);
const person = (properties: object) => ({ status: 'COMPLETE', results: [{ id: '31', properties }] });
/** No answer of any request: the links of a batch that has errors were not made. */
const refused = { refused: true, errors: [{}] };

/** The lead, its pipelines and its contact, which every conversion reads first. */
const start = [lead, leadPipelines, contact];

async function converted(input: object, answers: readonly object[]) {
  const { http, sent } = fakeHttp([...answers]);
  const given = LeadConvert.parse({ contact: { mode: 'create' }, organization: { mode: 'none' }, ...input });
  const got = await convertLead(callContext(http, cache), id, given);
  const calls = sent.map(({ method, url }) => `${method} ${url.replace(base, '').replace('/2026-09', '')}`);
  return { got, sent, calls, writes: calls.filter((call) => !call.startsWith('GET') && !call.endsWith('/read')) };
}

const typed = (from: string, to: string, associationTypeId: number) => ({
  kind: 'json',
  value: {
    inputs: [
      { from: { id: from }, to: { id: to }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId }] },
    ],
  },
});

describe('convertLead', () => {
  it('makes the organization and the deal, links everything, and moves the lead last', async () => {
    const { got, sent, writes } = await converted(
      { organization: { mode: 'create' }, deal: { name: 'Example deal' }, ownerId: '77' },
      [
        ...start,
        none,
        person({ company: 'Example Ltd', website: 'https://example.com' }),
        { id: '51', properties: { name: 'Example Ltd' } },
        none,
        done,
        none,
        none,
        done,
        dealPipelines,
        { id: '61', properties: { dealname: 'Example deal', dealstage: 'open', pipeline: 'default' } },
        none,
        done,
        lead,
      ],
    );
    expect(got).toEqual({ ok: true, value: { contactId: '31', organizationId: '51', dealId: '61' } });
    expect(writes).toEqual([
      'POST objects/companies',
      'POST associations/leads/companies/batch/create',
      'POST associations/contacts/companies/batch/create',
      'POST objects/deals',
      'POST associations/leads/deals/batch/create',
      'PATCH objects/leads/41',
    ]);
    const bodies = sent.filter(({ method, url }) => method !== 'GET' && !url.endsWith('/read')).map(({ body }) => body);
    expect(bodies[0]).toMatchObject({ value: { properties: { name: 'Example Ltd', hubspot_owner_id: '77' } } });
    expect(bodies[1]).toEqual(typed('41', '51', 580));
    expect(bodies[2]).toEqual(typed('31', '51', 1));
    expect(bodies[3]).toMatchObject({
      value: {
        properties: { dealname: 'Example deal', hubspot_owner_id: '77' },
        associations: [{ to: { id: '51' } }, { to: { id: '31' } }],
      },
    });
    expect(bodies[4]).toEqual(typed('41', '61', 582));
    expect(bodies[5]).toEqual({ kind: 'json', value: { properties: { hs_pipeline_stage: 'won' } } });
  });

  it('only moves the lead when neither an organization nor a deal is asked for', async () => {
    const { got, writes } = await converted({ contact: { mode: 'existing', id: '31' } }, [...start, lead]);
    expect(got).toEqual({ ok: true, value: { contactId: '31' } });
    expect(writes).toEqual(['PATCH objects/leads/41']);
  });

  it('takes the organization the lead links to when one is to be made', async () => {
    const own = linked('41', '52', 580);
    const { got, writes } = await converted({ organization: { mode: 'create' } }, [
      ...start,
      own,
      own,
      linked('31', '59', 1),
      lead,
    ]);
    expect(got).toEqual({ ok: true, value: { contactId: '31', organizationId: '52' } });
    expect(writes).toEqual(['PATCH objects/leads/41']);
  });

  it('gives the lead an existing organization, keeps the link to the one before, and not the contact', async () => {
    const { got, writes } = await converted({ organization: { mode: 'existing', id: '51' } }, [
      ...start,
      linked('41', '52', 580),
      done,
      linked('31', '59', 1),
      lead,
    ]);
    expect(got).toEqual({ ok: true, value: { contactId: '31', organizationId: '51' } });
    expect(writes).toEqual(['POST associations/leads/companies/batch/create', 'PATCH objects/leads/41']);
  });

  it.each([
    {
      why: 'was converted before',
      answers: [{ id: '41', properties: { hs_pipeline: 'sales', hs_pipeline_stage: 'won' } }, leadPipelines],
      code: 'conflict',
    },
    {
      why: 'is in a pipeline without a qualified stage',
      answers: [{ id: '41', properties: {} }, leadPipelines],
      code: 'rejected',
    },
    { why: 'has no primary contact', answers: [lead, leadPipelines, none], code: 'rejected' },
    {
      why: 'is to become another contact',
      input: { contact: { mode: 'existing', id: '39' } },
      answers: start,
      code: 'unsupported',
    },
    {
      why: 'has no organization name',
      input: { organization: { mode: 'create' } },
      answers: [...start, none, person({})],
      code: 'validation_failed',
    },
    {
      why: 'is to get a deal in no stage there is',
      input: { deal: { name: 'A', stageId: 'gone' } },
      answers: [lead, leadPipelines, dealPipelines],
      code: 'validation_failed',
    },
    {
      why: 'is to get a deal in a stage when the pipelines cannot be read',
      input: { deal: { name: 'A', stageId: 'open' } },
      answers: [lead, leadPipelines, refused],
      code: 'response_invalid',
    },
    {
      why: 'has a contact that is gone when an organization is to be made from it',
      input: { organization: { mode: 'create' } },
      answers: [...start, none, none],
      code: 'validation_failed',
    },
  ])('writes nothing for a lead that $why', async ({ input = {}, answers, code }) => {
    const { got, writes } = await converted(input, answers);
    expect(got).toMatchObject({ ok: false, error: { code } });
    expect(writes).toEqual([]);
  });

  it('names the stage of the deal by its path in the input', async () => {
    const { got } = await converted({ deal: { name: 'A', stageId: 'gone' } }, [lead, leadPipelines, dealPipelines]);
    expect(got).toMatchObject({ error: { issues: [{ path: 'deal.stageId' }] } });
  });

  it('makes the deal in the stage it names', async () => {
    const { got, sent, writes } = await converted({ deal: { name: 'A', stageId: 'open' } }, [
      lead,
      leadPipelines,
      dealPipelines,
      contact,
      dealPipelines,
      { id: '61', properties: { dealname: 'A', dealstage: 'open', pipeline: 'default' } },
      none,
      done,
      lead,
    ]);
    expect(got).toEqual({ ok: true, value: { contactId: '31', dealId: '61' } });
    expect(writes).toEqual([
      'POST objects/deals',
      'POST associations/leads/deals/batch/create',
      'PATCH objects/leads/41',
    ]);
    const made = sent.find(({ method, url }) => method === 'POST' && !url.endsWith('/read'));
    expect(made?.body).toMatchObject({ value: { properties: { dealstage: 'open', pipeline: 'default' } } });
  });

  it('names the records it made when a later step fails', async () => {
    const answers = [
      ...start,
      none,
      person({ company: 'Example Ltd' }),
      { id: '51', properties: { name: 'Example Ltd' } },
      none,
      done,
      linked('31', '59', 1),
      dealPipelines,
      { id: '61', properties: { dealname: 'A', dealstage: 'open' } },
      none,
      done,
      refused,
    ];
    const input = { organization: { mode: 'create' }, deal: { name: 'A' } };
    const partial = (got: Awaited<ReturnType<typeof converted>>['got']) => (got.ok ? undefined : got.error.partial);
    const organization = { objectType: 'organization', id: '51' };
    expect(partial((await converted(input, answers)).got)).toEqual([organization, { objectType: 'deal', id: '61' }]);
    expect(partial((await converted(input, [...answers.slice(0, 10), refused])).got)).toEqual([organization]);
    expect(partial((await converted(input, [...answers.slice(0, 5), refused])).got)).toBeUndefined();
  });

  it.each([0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 13, 14])('returns the failure of request %i', async (at) => {
    const every = [
      ...start,
      none,
      person({ company: 'Example Ltd' }),
      { id: '51', properties: { name: 'Example Ltd' } },
      none,
      done,
      none,
      none,
      done,
      dealPipelines,
      { id: '61', properties: { dealname: 'A', dealstage: 'open' } },
      none,
      done,
      lead,
    ];
    const { got, sent } = await converted({ organization: { mode: 'create' }, deal: { name: 'A' } }, [
      ...every.slice(0, at),
      refused,
    ]);
    expect(got.ok).toBe(false);
    expect(sent).toHaveLength(at + 1);
  });
});
