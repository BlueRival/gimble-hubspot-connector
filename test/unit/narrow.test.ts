import type { ErrorCode } from '@gimble/server';
import { fail, type HttpClient, type HttpRequest } from '@gimble/server/connector';
import { describe, expect, it } from 'vitest';
import { hubspot } from '../../src/index.js';
import { narrow } from '../../src/narrow.js';
import { callContext, fakeHttp } from './http.js';

const version = hubspot.configure({}).versions['2026-09'];
const features = version?.features ?? {};
const most = (got: Awaited<ReturnType<typeof narrow>>) =>
  got.ok
    ? [got.value.note, got.value.task, got.value.call, got.value.meeting, got.value.email].map(
        (activity) => activity?.maxLinks?.lead,
      )
    : got;
/** Refuses the requests for one kind of record, and answers every other with an empty page. */
const refusing = (path: string, code: ErrorCode): HttpClient => {
  const refused = fail(code, 'No.', { retryable: false });
  const { http } = fakeHttp([{ results: [] }]);
  const about = ({ url }: HttpRequest) => url.endsWith(`/${path}`);
  return {
    json: async (request, schema, classify) => (about(request) ? refused : http.json(request, schema, classify)),
    text: async (request, classify) => (about(request) ? refused : http.text(request, classify)),
  };
};

describe('narrow', () => {
  it('decides what each connection supports', () => {
    expect(version?.narrow).toBe(narrow);
  });

  it('changes nothing when the connection can read leads and emails, asking for one of each', async () => {
    const { http, sent } = fakeHttp([{ results: [] }, { results: [] }]);
    expect(await narrow(callContext(http), features)).toEqual({ ok: true, value: features });
    expect(sent.map(({ method, url, query }) => [method, url, query])).toEqual([
      ['GET', 'https://api.hubapi.com/crm/objects/2026-09/leads', { limit: '1' }],
      ['GET', 'https://api.hubapi.com/crm/objects/2026-09/emails', { limit: '1' }],
    ]);
  });

  it.each(['permission_denied', 'not_found', 'validation_failed', 'rejected'] as const)(
    'leaves out leads and the links to them when the CRM answers a request for leads with %s, and nothing else',
    async (code) => {
      const got = await narrow(callContext(refusing('leads', code)), features);
      expect(most(got)).toEqual([0, 0, 0, 0, 0]);
      const { lead: _, ...others } = features;
      expect(got.ok && Object.keys(got.value).toSorted()).toEqual(Object.keys(others).toSorted());
    },
  );

  it.each(['auth_required', 'unavailable'] as const)('returns %s, which says nothing about leads', async (code) => {
    expect(await narrow(callContext(refusing('leads', code)), features)).toMatchObject({ ok: false, error: { code } });
  });

  it('leaves out emails, and nothing else, when the key may not read them', async () => {
    const got = await narrow(callContext(refusing('emails', 'permission_denied')), features);
    const { email: _, ...others } = features;
    expect(got).toEqual({ ok: true, value: others });
  });

  it('returns another refusal of emails, which says nothing about the key', async () => {
    const got = await narrow(callContext(refusing('emails', 'unavailable')), features);
    expect(got).toMatchObject({ ok: false, error: { code: 'unavailable' } });
  });
});
