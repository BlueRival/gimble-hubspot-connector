import { FieldDefinition, MeetingUpdate } from '@gimble/core';
import { TenantSettings } from '@gimble/core/connector';
import { describe, expect, it } from 'vitest';
import { meetingCreated, meetingOf, meetingProperties } from '../../src/map/meeting.js';

const definitions = [
  FieldDefinition.parse({
    objectType: 'meeting',
    key: 'region',
    label: 'Region',
    type: 'text',
    custom: true,
    required: false,
    readOnly: false,
  }),
];
const view = { definitions, settings: TenantSettings.parse({}) };
const write = (changes: object) => MeetingUpdate.parse(changes);
const record = (properties: Record<string, string | null>) => ({
  id: '52',
  properties,
  createdAt: '2026-01-02T03:04:05.000Z',
  updatedAt: '2026-01-03T03:04:05.000Z',
});
const user = (id: string) => ({ ref: { objectType: 'user', id } });
const contact = (id: string) => ({ ref: { objectType: 'contact', id } });
const start = '2026-02-01T09:00:00.000Z';
const end = '2026-02-01T10:00:00.000Z';

describe('meetingOf', () => {
  it('maps every field, the custom fields, the links and who attends, with no all-day flag', () => {
    const links = [{ objectType: 'contact', id: '31' }] as const;
    const meeting = meetingOf(
      record({
        hs_meeting_title: 'Product demo',
        hs_meeting_body: 'Show the new reports.',
        hubspot_owner_id: '77',
        hs_timestamp: start,
        hs_meeting_start_time: start,
        hs_meeting_end_time: end,
        hs_meeting_location: 'Room 4',
        hs_attendee_owner_ids: '77;78',
        region: 'North',
      }),
      view,
      links,
    );
    expect(meeting).toEqual({
      id: '52',
      createdAt: '2026-01-02T03:04:05.000Z',
      updatedAt: '2026-01-03T03:04:05.000Z',
      subject: 'Product demo',
      body: 'Show the new reports.',
      bodyHtml: 'Show the new reports.',
      ownerId: '77',
      startAt: start,
      endAt: end,
      allDay: false,
      location: 'Room 4',
      attendees: [
        { ref: { objectType: 'user', id: '77' } },
        { ref: { objectType: 'user', id: '78' } },
        { ref: { objectType: 'contact', id: '31' } },
      ],
      customFields: { region: { type: 'text', value: 'North' } },
      links,
    });
  });

  it('ends a meeting with no end time when it starts', () => {
    const meeting = meetingOf(record({ hs_meeting_start_time: start, hs_meeting_end_time: '' }), view);
    expect([meeting.startAt, meeting.endAt]).toEqual([start, start]);
  });

  it('starts a meeting with no start time at its activity time', () => {
    const meeting = meetingOf(record({ hs_timestamp: start, hs_meeting_end_time: end }), view);
    expect([meeting.startAt, meeting.endAt]).toEqual([start, end]);
  });

  it('starts and ends a meeting with no start and no activity time at its creation', () => {
    const meeting = meetingOf(record({ hs_meeting_start_time: null, hs_timestamp: '' }), view);
    expect([meeting.startAt, meeting.endAt]).toEqual(['2026-01-02T03:04:05.000Z', '2026-01-02T03:04:05.000Z']);
  });
});

describe('meetingProperties', () => {
  it('sends every field, the start also as the activity time, and the custom fields, and no links', () => {
    const changes = write({
      subject: 'Product demo',
      body: 'Show the new reports.',
      ownerId: '77',
      startAt: start,
      endAt: end,
      allDay: false,
      location: 'Room 4',
      attendees: [user('77'), user('78'), user('77'), contact('31')],
      customFields: { region: { type: 'text', value: 'South' } },
      links: [{ objectType: 'contact', id: '31' }],
    });
    expect(meetingProperties(changes, view, [])).toEqual({
      ok: true,
      value: {
        hs_meeting_title: 'Product demo',
        hs_meeting_body: 'Show the new reports.',
        hubspot_owner_id: '77',
        hs_timestamp: start,
        hs_meeting_start_time: start,
        hs_meeting_end_time: end,
        hs_meeting_location: 'Room 4',
        hs_attendee_owner_ids: '77;78',
        region: 'South',
      },
    });
  });

  it('empties the properties behind the fields named in clear', () => {
    expect(meetingProperties(write({ endAt: end }), view, ['location', 'body'])).toEqual({
      ok: true,
      value: { hs_meeting_body: '', hs_meeting_location: '', hs_meeting_end_time: end },
    });
  });
});

describe('meetingCreated', () => {
  it('links the contacts who attend, each once', () => {
    const links = [{ objectType: 'contact', id: '31' }];
    const got = meetingCreated(write({ links, attendees: [contact('31'), contact('32'), user('77')] }));
    expect(got.ok && got.value.associations.map(({ id }) => id)).toEqual(['31', '32']);
  });

  it.each([
    ['an address without a record', { email: 'guest@example.com' }],
    ['a lead', { ref: { objectType: 'lead', id: '5' } }],
    ['an answer', { ...contact('31'), response: 'accepted' }],
  ])('refuses an attendee that is %s', (_, attendee) => {
    const got = meetingCreated(write({ attendees: [user('77'), attendee] }));
    expect(got).toMatchObject({ ok: false, error: { code: 'validation_failed', issues: [{ path: 'attendees.1' }] } });
  });

  it('links the meeting with the default type of each object and sets nothing else', () => {
    const links = [
      { objectType: 'contact', id: '31' },
      { objectType: 'organization', id: '6' },
      { objectType: 'deal', id: '9' },
    ];
    expect(meetingCreated(write({ links }))).toEqual({
      ok: true,
      value: {
        properties: {},
        associations: [
          { id: '31', typeId: 200 },
          { id: '6', typeId: 188 },
          { id: '9', typeId: 212 },
        ],
        linked: links,
      },
    });
  });

  it('refuses a link to a record a meeting cannot link to', () => {
    const got = meetingCreated(write({ links: [{ objectType: 'user', id: '5' }] }));
    expect(got).toMatchObject({ ok: false, error: { code: 'validation_failed', issues: [{ path: 'links.0' }] } });
  });
});
