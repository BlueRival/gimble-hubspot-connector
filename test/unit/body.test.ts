import { describe, expect, it } from 'vitest';
import { bodyOf, bodySent } from '../../src/map/body.js';

describe('the body of an activity', () => {
  it('is sent as HTML and read as plain text, with the HTML as HubSpot keeps it', () => {
    expect(bodySent('a < b', 'hs_note_body')).toEqual({ hs_note_body: 'a &lt; b' });
    expect(bodyOf({ hs_note_body: 'a &lt; b' }, 'hs_note_body')).toEqual({ body: 'a < b', bodyHtml: 'a &lt; b' });
  });

  it('is left out when it is empty or not given', () => {
    expect([bodyOf({ hs_note_body: '' }, 'hs_note_body'), bodyOf({}, 'hs_note_body')]).toEqual([{}, {}]);
    expect(bodySent(undefined, 'hs_note_body')).toEqual({});
  });
});
