import { describe, expect, it } from 'vitest';
import { bodyOf, bodySent } from '../../src/map/body.js';

const read = (html: string | null) => bodyOf({ hs_note_body: html }, 'hs_note_body');
const plain = (html: string) => read(html).body;

describe('the body of an activity', () => {
  it.each([
    ['a < b & c > d', 'a &lt; b &amp; c &gt; d'],
    ['one\ntwo\r\nthree', 'one<br>two<br>three'],
    ['Write &lt; for <', 'Write &amp;lt; for &lt;'],
  ])('sends %j as HTML that reads back as the same text', (text, html) => {
    expect(bodySent(text, 'hs_note_body')).toEqual({ hs_note_body: html });
    expect(plain(html)).toBe(text.replaceAll('\r\n', '\n'));
  });

  it('starts a new line where a block, a list item or a line break ends', () => {
    expect(plain('<div class="x"><P>one</P><p>two<br/>three</p><ul><li>four</li></ul></div>')).toBe(
      'one\ntwo\nthree\nfour',
    );
  });

  it('reads named and numbered characters, and leaves what is not one', () => {
    expect(plain('&quot;&#39;&#x41;&nbsp;&constructor; &#x110000; &#xzz; R&D')).toBe(
      '"\'A &constructor; &#x110000; &#xzz; R&D',
    );
  });

  it('keeps a < that starts no tag', () => {
    expect(plain('a < b, c <d> e < f > g <!-- x -->')).toBe('a < b, c  e < f > g');
  });

  it('takes no longer for a very long word after a <', () => {
    const text = `<${'a'.repeat(300_000)}`;
    expect(plain(text)).toBe(text);
  });

  it('gives the HTML as HubSpot keeps it', () => {
    expect(read('<p>one</p>')).toEqual({ body: 'one', bodyHtml: '<p>one</p>' });
  });

  it('has no plain text when the HTML has none, and nothing when it is empty', () => {
    expect([read('<p></p>'), read(''), read(null)]).toEqual([{ bodyHtml: '<p></p>' }, {}, {}]);
  });

  it('sends nothing for a body that is not given', () => {
    expect(bodySent(undefined, 'hs_note_body')).toEqual({});
  });
});
