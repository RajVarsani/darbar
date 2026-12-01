// pure text editing for the Slack composer: triggers, formatting, mention tokens and serialisation

export type Trigger = { kind: '@' | '#' | ':'; start: number; query: string };
// a mention shown in the box as `text` and sent to Slack as `wire`
export type Token = { text: string; wire: string; kind: 'user' | 'group' | 'channel' | 'special' };

// the picker trigger the caret sits in: @word, #word or :word right after a space or the line start
export function findTrigger(text: string, caret: number): Trigger | null {
  const before = text.slice(0, caret);
  const m = /(^|[\s(])([@#:])([\w.\-+']*)$/.exec(before);
  if (!m) return null;
  const kind = m[2] as Trigger['kind'];
  const query = m[3]!;
  if (kind === ':' && query.length < 2) return null;
  return { kind, start: caret - query.length - 1, query };
}

export type Edit = { text: string; selStart: number; selEnd: number };

export function wrap(text: string, s: number, e: number, open: string, close = open): Edit {
  const inner = text.slice(s, e);
  if (inner.startsWith(open) && inner.endsWith(close) && inner.length >= open.length + close.length) {
    const un = inner.slice(open.length, inner.length - close.length);
    return { text: text.slice(0, s) + un + text.slice(e), selStart: s, selEnd: s + un.length };
  }
  return { text: text.slice(0, s) + open + inner + close + text.slice(e), selStart: s + open.length, selEnd: e + open.length };
}

// prefix every selected line (lists and quotes); a second press removes it
export function prefixLines(text: string, s: number, e: number, prefix: (i: number) => string): Edit {
  const lineStart = text.lastIndexOf('\n', s - 1) + 1;
  const lineEnd = text.indexOf('\n', e) === -1 ? text.length : text.indexOf('\n', e);
  const lines = text.slice(lineStart, lineEnd).split('\n');
  const has = lines.every((l, i) => l.startsWith(prefix(i)));
  const next = lines.map((l, i) => (has ? l.slice(prefix(i).length) : prefix(i) + l)).join('\n');
  return { text: text.slice(0, lineStart) + next + text.slice(lineEnd), selStart: lineStart, selEnd: lineStart + next.length };
}

export function codeBlock(text: string, s: number, e: number): Edit {
  const inner = text.slice(s, e);
  const block = '```\n' + inner + '\n```';
  return { text: text.slice(0, s) + block + text.slice(e), selStart: s + 4, selEnd: s + 4 + inner.length };
}

export function link(text: string, s: number, e: number, url: string): Edit {
  const label = text.slice(s, e) || url;
  const out = `<${url}|${label}>`;
  return { text: text.slice(0, s) + out + text.slice(e), selStart: s + out.length, selEnd: s + out.length };
}

// the tokens still present in the text, longest first so "@Ann Lee" wins over "@Ann"
export const live = (tokens: Token[], text: string) =>
  [...new Map(tokens.filter(t => text.includes(t.text)).map(t => [t.text, t])).values()].toSorted((a, b) => b.text.length - a.text.length);

// Slack's wire form: pills become <@U..>, <!subteam^S..>, <#C..>, <!here>; '&', '<' and '>' typed by hand are escaped
export function serialise(text: string, tokens: Token[]): string {
  const list = live(tokens, text);
  let out = '';
  let i = 0;
  while (i < text.length) {
    const t = list.find(x => text.startsWith(x.text, i));
    if (t) { out += t.wire; i += t.text.length; continue; }
    const ch = text[i]!;
    // keep links the toolbar wrote (<url|label>) as Slack mrkdwn
    if (ch === '<') {
      const end = text.indexOf('>', i);
      const inner = end > i ? text.slice(i + 1, end) : '';
      if (end > i && /^https?:\/\/[^\s|<>]+(\|[^<>]*)?$/.test(inner)) { out += text.slice(i, end + 1); i = end + 1; continue; }
    }
    out += ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch;
    i += 1;
  }
  return out;
}

// the backdrop's pieces: plain text and pill ranges
export function pieces(text: string, tokens: Token[]): { text: string; pill?: Token['kind'] }[] {
  const list = live(tokens, text);
  const out: { text: string; pill?: Token['kind'] }[] = [];
  let i = 0, buf = '';
  while (i < text.length) {
    const t = list.find(x => text.startsWith(x.text, i));
    if (t) { if (buf) out.push({ text: buf }); buf = ''; out.push({ text: t.text, pill: t.kind }); i += t.text.length; continue; }
    buf += text[i]; i += 1;
  }
  if (buf) out.push({ text: buf });
  return out;
}
