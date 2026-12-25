// The text of notes, tasks, calls and meetings, which HubSpot keeps as HTML: a test account gave "a < b & c" back as
// "a &lt; b &amp; c", and kept "<p>" and "<br>" as they were sent (2026-12-24). Written from:
// https://developers.hubspot.com/docs/api-reference/latest/crm/activities/notes/guide (hs_note_body)
import type { Note } from '@gimble/server';
import { entry, type Properties, type Sent, text } from './record.js';

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;' } as const;
const characters: ReadonlyMap<string, string> = new Map(
  Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }),
);
/** The tags after which a new line starts. */
const lineEnds: ReadonlySet<string> = new Set(['br', '/p', '/div', '/li', '/tr', '/h1', '/h2', '/h3', '/h4']);
const lastCharacter = 0x10_ffff;

function htmlOf(plain: string): string {
  const escaped = Object.entries(escapes).reduce((done, [character, name]) => done.replaceAll(character, name), plain);
  return escaped.replaceAll('\r\n', '<br>').replaceAll('\n', '<br>');
}

/** The character of a reference such as `&lt;` or `&#39;`, or the text itself when it is not one. */
function decoded(whole: string, name: string): string {
  if (!name.startsWith('#')) return characters.get(name) ?? whole;
  const code = name.startsWith('#x') ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
  return Number.isInteger(code) && code <= lastCharacter ? String.fromCodePoint(code) : whole;
}

/** A tag or a comment from after its `<`: the name of a tag with its slash, such as `br` or `/p`, then the rest. */
const tag = /^(?:(\/?[a-z]\w*)(?!\w)|!--)[^>]*>/i;

/** What is left of the text after a `<`: a new line where the tag ends one, and what follows the tag. */
function afterTag(part: string): string {
  const [whole, name = ''] = tag.exec(part) ?? [];
  if (whole === undefined) return `<${part}`;
  return `${lineEnds.has(name.toLowerCase()) ? '\n' : ''}${part.slice(whole.length)}`;
}

function plainOf(html: string): string {
  const [first = '', ...rest] = html.split('<');
  const plain = [first, ...rest.map(afterTag)].join('');
  return plain.replaceAll(/&(#?\w+);/g, decoded).trimEnd();
}

/** The body as plain text and as HubSpot keeps it. */
export function bodyOf(properties: Properties, key: string): Pick<Note, 'body' | 'bodyHtml'> {
  const html = text(properties, key);
  if (html === undefined) return {};
  const plain = plainOf(html);
  return { ...entry('body', plain === '' ? undefined : plain), bodyHtml: html };
}

/** The property to send for a plain text body. */
export const bodySent = (body: string | undefined, key: string): Sent =>
  body === undefined ? {} : { [key]: htmlOf(body) };
