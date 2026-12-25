// The text of notes, tasks, calls and meetings, which HubSpot keeps as HTML: a test account gave "a < b & c" back as
// "a &lt; b &amp; c", and kept "<p>" and "<br>" as they were sent (2026-12-24). Written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/activities/notes/guide (hs_note_body)
import type { Note } from '@gimble/server';
import { bodyOf as bodyFrom, textToHtml } from '@gimble/server/connector';
import { type Properties, type Sent, text } from './record.js';

/** The body as plain text and as HubSpot keeps it. */
export const bodyOf = (properties: Properties, key: string): Pick<Note, 'body' | 'bodyHtml'> =>
  bodyFrom(text(properties, key));

/** The property to send for a plain text body. */
export const bodySent = (body: string | undefined, key: string): Sent =>
  body === undefined ? {} : { [key]: textToHtml(body) };
