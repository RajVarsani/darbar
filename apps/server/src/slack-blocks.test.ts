import { describe, expect, test } from 'bun:test';
import { blocksOf } from './slack-blocks';

const listBlock = {
  type: 'rich_text',
  elements: [
    { type: 'rich_text_section', elements: [{ type: 'text', text: 'thank you\n' }] },
    {
      type: 'rich_text_list', style: 'ordered', indent: 0, border: 0,
      elements: [
        { type: 'rich_text_section', elements: [{ type: 'text', text: 'How would this be done?' }] },
        { type: 'rich_text_section', elements: [{ type: 'text', text: 'Noted on the styling only' }, { type: 'text', text: ' now', style: { bold: true } }] },
      ],
    },
    { type: 'rich_text_list', style: 'ordered', indent: 0, offset: 2, elements: [{ type: 'rich_text_section', elements: [{ type: 'link', url: 'https://x.dev', text: 'New question' }, { type: 'user', user_id: 'U0A' }, { type: 'emoji', name: 'tada', unicode: '1f389' }] }] },
  ],
};

describe('blocksOf', () => {
  test('keeps ordered lists with style, offset and indent', () => {
    const b = blocksOf({ blocks: [listBlock] })!;
    expect(b.map((e) => e.type)).toEqual(['rich_text_section', 'rich_text_list', 'rich_text_list']);
    expect(b[1]).toMatchObject({ style: 'ordered' });
    expect(b[2]).toMatchObject({ style: 'ordered', offset: 2 });
    expect((b[1] as any).elements[1].elements[1]).toEqual({ type: 'text', text: ' now', style: { bold: true } });
  });

  test('keeps nested bullets, quotes, preformatted and inline kinds', () => {
    const b = blocksOf({ blocks: [{ type: 'rich_text', elements: [
      { type: 'rich_text_list', style: 'bullet', indent: 0, elements: [{ type: 'rich_text_section', elements: [{ type: 'text', text: 'a' }] }] },
      { type: 'rich_text_list', style: 'bullet', indent: 1, elements: [{ type: 'rich_text_section', elements: [{ type: 'text', text: 'b' }] }] },
      { type: 'rich_text_quote', elements: [{ type: 'text', text: 'q', style: { italic: true } }] },
      { type: 'rich_text_preformatted', elements: [{ type: 'text', text: 'let x = 1' }] },
    ] }] })!;
    expect(b.map((e) => e.type)).toEqual(['rich_text_list', 'rich_text_list', 'rich_text_quote', 'rich_text_preformatted']);
    expect(b[1]).toMatchObject({ style: 'bullet', indent: 1 });
  });

  test('drops unknown fields and types, non rich_text blocks and plain-only messages', () => {
    expect(blocksOf({ blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'x' } }] })).toBeUndefined();
    expect(blocksOf({ text: 'hi' })).toBeUndefined();
    expect(blocksOf({ blocks: [{ type: 'rich_text', elements: [{ type: 'rich_text_section', elements: [{ type: 'text', text: 'hi' }] }] }] })).toBeUndefined();
    const b = blocksOf({ blocks: [{ type: 'rich_text', elements: [{ type: 'rich_text_quote', evil: 1, elements: [{ type: 'weird', text: 'x' }, { type: 'text', text: 'y', junk: 1 }] }] }] })!;
    expect(b).toEqual([{ type: 'rich_text_quote', elements: [{ type: 'text', text: 'y' }] }]);
  });
});
