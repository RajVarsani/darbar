import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SlackRichElement } from '../../../lib/api/types';
import type { Directory } from './mrkdwn';
import { RichText } from './rich-text';

const dir: Directory = { users: { U1: { name: 'Ada' } as never }, channels: {}, names: {}, self: new Set() };
const sec = (...t: string[]) => ({ type: 'rich_text_section' as const, elements: t.map(text => ({ type: 'text', text })) });
const html = (blocks: SlackRichElement[]) => renderToStaticMarkup(<RichText blocks={blocks} dir={dir} />);

describe('RichText', () => {
  test('an ordered list after a section keeps its numbering', () => {
    const out = html([sec('thank you\n'), { type: 'rich_text_list', style: 'ordered', elements: [sec('How would this be done?'), sec('Noted')] }, { type: 'rich_text_list', style: 'ordered', offset: 2, elements: [sec('New question')] }]);
    expect(out).toContain('thank you</p>');
    expect(out.match(/<ol[^>]*>/g)).toHaveLength(2);
    expect(out).toContain('start="1"');
    expect(out).toContain('start="3"');
    expect(out).toContain('<li>How would this be done?</li>');
  });

  test('nested bullets indent by depth and change marker', () => {
    const out = html([
      { type: 'rich_text_list', style: 'bullet', elements: [sec('a')] },
      { type: 'rich_text_list', style: 'bullet', indent: 1, elements: [sec('b')] },
    ]);
    expect(out).toContain('list-style-type:disc');
    expect(out).toContain('data-depth="1"');
    expect(out).toContain('list-style-type:circle');
  });

  test('styles, links, mentions, quotes and code blocks', () => {
    const out = html([
      { type: 'rich_text_section', elements: [{ type: 'text', text: 'hi', style: { bold: true, italic: true } }, { type: 'user', user_id: 'U1' }, { type: 'link', url: 'javascript:alert(1)', text: 'bad' }, { type: 'link', url: 'https://a.dev', text: 'ok' }, { type: 'text', text: 'x', style: { code: true, strike: true } }] },
      { type: 'rich_text_quote', elements: [{ type: 'text', text: 'quoted' }] },
      { type: 'rich_text_preformatted', elements: [{ type: 'text', text: 'a < b' }] },
    ]);
    expect(out).toContain('<i><b>hi</b></i>');
    expect(out).toContain('@Ada');
    expect(out).not.toContain('javascript:');
    expect(out).toContain('href="https://a.dev/"');
    expect(out).toContain('<s><code>x</code></s>');
    expect(out).toContain('<blockquote');
    expect(out).toContain('a &lt; b</pre>');
  });
});
