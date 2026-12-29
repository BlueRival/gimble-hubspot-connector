// Who attends a HubSpot meeting. The meetings guide says nothing about it; read from an account on 2026-12-28: the
// property `hs_attendee_owner_ids` "Stores the owner ids of any attendees who are users in the portal", and the
// read-only `hs_all_attendee_emails` lists those users and every contact the meeting is linked to.
import type { MeetingAttendee, MeetingUpdate } from '@gimble/server';
import type { Outcome } from '@gimble/server/connector';
import type { Link } from '../links.js';
import { invalid, type Properties, type Sent, text } from './record.js';

/** The meeting property that holds the owner ids of the users who attend, joined with semicolons. */
export const attendingUsers = 'hs_attendee_owner_ids';

const unknown = 'This CRM takes only users and contacts as attendees. Give each one with the `ref` of its record.';
const unanswered = 'This CRM keeps no answer of an attendee. Leave out `response`.';

/** The attendees of a meeting: its users, then the contacts among its links. */
export function attendeesOf(properties: Properties, links: readonly Link[]) {
  const users = (text(properties, attendingUsers) ?? '').split(';').filter((id) => id !== '');
  const contacts = links.filter(({ objectType }) => objectType === 'contact');
  return [...users.map((id) => ({ objectType: 'user', id })), ...contacts].map((ref) => ({ ref }));
}

/** Why an attendee cannot be written, if it cannot. */
function refusalOf({ ref, response = 'none' }: MeetingAttendee): string | undefined {
  if (ref?.objectType !== 'user' && ref?.objectType !== 'contact') return unknown;
  return response === 'none' ? undefined : unanswered;
}

/** The attendees a write gives, each once: the ids of the users, and the contacts, which HubSpot takes as links. */
export interface Attending {
  readonly users: readonly string[];
  readonly contacts: readonly Link[];
}

export function attendingOf(attendees: readonly MeetingAttendee[] = []): Outcome<Attending> {
  for (const [index, attendee] of attendees.entries()) {
    const refusal = refusalOf(attendee);
    if (refusal !== undefined) return invalid(`attendees.${index}`, refusal);
  }
  const idsOf = (type: string) => {
    const refs = attendees.flatMap(({ ref }) => (ref?.objectType === type ? [ref.id] : []));
    return [...new Set<string>(refs)];
  };
  const contacts = idsOf('contact').map((id): Link => ({ objectType: 'contact', id }));
  return { ok: true, value: { users: idsOf('user'), contacts } };
}

/** The property to send for the users who attend. */
export function attendeesSent({ attendees }: MeetingUpdate): Outcome<Sent> {
  if (attendees === undefined) return { ok: true, value: {} };
  const attending = attendingOf(attendees);
  return attending.ok ? { ok: true, value: { [attendingUsers]: attending.value.users.join(';') } } : attending;
}

/** The links together with the contacts who attend, each contact once. */
export function withContacts(links: readonly Link[], contacts: readonly Link[]): readonly Link[] {
  const linked = new Set(links.filter(({ objectType }) => objectType === 'contact').map(({ id }) => id));
  return [...links, ...contacts.filter(({ id }) => !linked.has(id))];
}
