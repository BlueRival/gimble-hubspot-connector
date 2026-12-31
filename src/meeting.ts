// The meeting handlers, written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/activities/meetings/guide
// https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide
import type { Meeting, MeetingCreate, MeetingUpdate } from '@gimble/core';
import type { FeatureOf, ObjectHandler } from '@gimble/core/connector';
import { readOnly, readWrite, unreadable } from './features.js';
import { type Link, linkedRecords } from './links.js';
import { contactObject, meetingCreated, meetingLinks, meetingOf, meetingProperties } from './map/meeting.js';
import { objectHandler } from './object.js';
import { attendingOf, withContacts } from './map/attendees.js';
import { activityRelinks, type Relinks } from './relink.js';

const relinksOf = activityRelinks(meetingLinks);

/**
 * The changes to the links of a meeting. The contacts who attend are links: attendees given alone replace the linked
 * contacts and leave the other links, and given together with links they are added to them.
 */
const relinks: Relinks<MeetingUpdate> = ({ links, attendees }, clear) => {
  const attending = attendingOf(attendees);
  if (!attending.ok) return attending;
  const { contacts } = attending.value;
  if (links !== undefined || attendees === undefined)
    return relinksOf({ links: links && withContacts(links, contacts) }, clear);
  const every = relinksOf({ links: contacts }, clear);
  if (!every.ok) return every;
  const toContacts = every.value.filter(({ relation }) => relation.to === contactObject);
  return { ok: true, value: toContacts.map((relink) => ({ ...relink, field: 'attendees' })) };
};

const { listDeleted: _, ...handlers } = objectHandler<Meeting, MeetingCreate, MeetingUpdate, readonly Link[]>({
  objectType: 'meeting',
  path: 'meetings',
  modifiedProperty: 'hs_lastmodifieddate',
  links: (ctx, ids) => linkedRecords(ctx, meetingLinks, ids),
  read: meetingOf,
  properties: meetingProperties,
  created: meetingCreated,
  relinks,
});

/** HubSpot does not list deleted meetings: "not yet supported for object type 0-47" (seen on 2026-12-23). */
export const meetings: ObjectHandler<Meeting, MeetingCreate, MeetingUpdate> = handlers;

/** A field HubSpot requires on a meeting: given on create, and never emptied. */
const required = { readable: true, writable: 'always', requiredOnCreate: true, clearable: false } as const;

/**
 * What meetings support. A meeting links only to contacts, organizations, deals and leads.
 * Its title, owner and start are required, because HubSpot requires them. HubSpot keeps no all-day
 * flag, so a write may give it only as false.
 */
export const meetingFeatures: FeatureOf<'meeting'> = {
  modifiedSince: 'best_effort',
  searchFields: [],
  customFields: true,
  optimisticConcurrency: false,
  deletion: 'recoverable',
  maxLinks: { user: 0, pipeline: 0, task: 0, call: 0, meeting: 0, note: 0, email: 0 },
  fields: {
    subject: required,
    body: readWrite,
    bodyHtml: readOnly,
    ownerId: required,
    startAt: required,
    endAt: required,
    allDay: unreadable,
    location: readWrite,
    attendees: { ...readWrite, clearable: false },
    links: { readable: true, writable: 'always', requiredOnCreate: true, clearable: false },
  },
};
