import type { SlackRichElement, SlackRichInline } from '@darbar/core';

// DAR-553: what the sync keeps of a message's rich_text blocks. Whitelisted kinds and fields only,
// kept when the message has structure (list, quote, code block) or styled text; plain messages render from `text`.

type Json = Record<string, any>;
const MAX_ELEMENTS = 600;
const STYLES = ['bold', 'italic', 'strike', 'code'] as const;
const str = (v: unknown, n = 4000) => (typeof v === 'string' ? v.slice(0, n) : undefined);
const num = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 20 ? (v as number) : undefined);

function inlineOf(e: Json): SlackRichInline | null {
  if (!e || typeof e !== 'object') return null;
  const style = e.style && typeof e.style === 'object' ? Object.fromEntries(STYLES.filter((k) => e.style[k] === true).map((k) => [k, true])) : {};
  const withStyle = Object.keys(style).length ? { style } : {};
  switch (e.type) {
    case 'text': return { type: 'text', text: str(e.text) ?? '', ...withStyle };
    case 'link': return { type: 'link', url: str(e.url, 2000) ?? '', ...(str(e.text) ? { text: str(e.text) } : {}), ...withStyle };
    case 'user': return str(e.user_id, 40) ? { type: 'user', user_id: str(e.user_id, 40), ...withStyle } : null;
    case 'usergroup': return str(e.usergroup_id, 40) ? { type: 'usergroup', usergroup_id: str(e.usergroup_id, 40), ...withStyle } : null;
    case 'channel': return str(e.channel_id, 40) ? { type: 'channel', channel_id: str(e.channel_id, 40), ...withStyle } : null;
    case 'emoji': return str(e.name, 100) ? { type: 'emoji', name: str(e.name, 100) } : null;
    case 'broadcast': return str(e.range, 20) ? { type: 'broadcast', range: str(e.range, 20) } : null;
    case 'date': return { type: 'date', ...(Number.isFinite(e.timestamp) ? { timestamp: e.timestamp } : {}), ...(str(e.fallback) ? { fallback: str(e.fallback) } : {}) };
    case 'color': return str(e.value, 20) ? { type: 'color', value: str(e.value, 20) } : null;
    default: return null;
  }
}

const inlines = (list: unknown): SlackRichInline[] => (Array.isArray(list) ? list : []).map(inlineOf).filter((x): x is SlackRichInline => !!x);

function elementOf(e: Json): SlackRichElement | null {
  if (!e || typeof e !== 'object') return null;
  if (e.type === 'rich_text_section' || e.type === 'rich_text_quote' || e.type === 'rich_text_preformatted') return { type: e.type, elements: inlines(e.elements) };
  if (e.type !== 'rich_text_list') return null;
  const items = (Array.isArray(e.elements) ? e.elements : []).filter((i: Json) => i?.type === 'rich_text_section').map((i: Json) => ({ type: 'rich_text_section' as const, elements: inlines(i.elements) }));
  return { type: 'rich_text_list', style: e.style === 'ordered' ? 'ordered' : 'bullet', ...(num(e.indent) ? { indent: num(e.indent) } : {}), ...(num(e.offset) ? { offset: num(e.offset) } : {}), elements: items };
}

const styled = (e: SlackRichElement): boolean =>
  e.type === 'rich_text_list' ? e.elements.some(styled) : e.elements.some((i) => !!i.style);

export function blocksOf(m: Json): SlackRichElement[] | undefined {
  const out: SlackRichElement[] = [];
  for (const b of Array.isArray(m?.blocks) ? m.blocks : []) {
    if (b?.type !== 'rich_text') continue;
    for (const e of Array.isArray(b.elements) ? b.elements : []) {
      const el = elementOf(e);
      if (el) out.push(el);
    }
  }
  const size = out.reduce((n, e) => n + 1 + e.elements.length, 0);
  if (!out.length || size > MAX_ELEMENTS) return undefined;
  return out.some((e) => e.type !== 'rich_text_section' || styled(e)) ? out : undefined;
}
