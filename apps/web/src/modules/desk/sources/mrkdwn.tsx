import { Fragment, type ReactNode } from 'react';
import type { SlackPerson } from '../../../lib/api/types';
import { own, ownText } from '../../../lib/format/own';
import { safeHttp, safeHttps } from '../../../lib/format/slack-text';
import { emoji } from './emoji';
import styles from './slack.module.css';

// Slack mrkdwn as React: mentions, channels, links, emoji, *bold* _italic_ ~strike~, `code`,
// ```blocks```, > quotes and bullets. Text only ever becomes React text nodes.

export type Directory = {
  users: Record<string, SlackPerson>;
  // DAR-519 workspace emoji by name: an image url, or an alias of a standard emoji
  emoji?: Record<string, { url: string | null; aliasOf: string | null }>;
  channels: Record<string, { name: string }>;
  names: Record<string, string>;
  self: Set<string>;
};

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>' };
const decode = (s: string) => s.replace(/&(amp|lt|gt);/g, (m, e: string) => ENTITY[e] ?? m);

// keys by position inside each array, so a re-render keeps every node mounted
const keyed = (nodes: ReactNode[]) => nodes.map((n, i) => <Fragment key={i}>{n}</Fragment>);

export function entity(inner: string, dir: Directory): ReactNode {
  const bar = inner.indexOf('|');
  const target = bar < 0 ? inner : inner.slice(0, bar);
  const label = bar < 0 ? '' : decode(inner.slice(bar + 1));
  if (target.startsWith('@')) {
    const id = target.slice(1);
    const name = own(dir.users, id)?.name || ownText(dir.names, id) || label || id;
    return <span className={styles.mention} data-self={dir.self.has(id) || undefined}>@{name}</span>;
  }
  if (target.startsWith('#')) {
    const id = target.slice(1);
    return <span className={styles.mention}>#{own(dir.channels, id)?.name || label || id}</span>;
  }
  if (target.startsWith('!')) {
    const cmd = target.slice(1);
    if (/^(channel|here|everyone)$/.test(cmd)) return <span className={styles.mention} data-self="">@{cmd}</span>;
    if (cmd.startsWith('subteam^')) return <span className={styles.mention}>{label || '@group'}</span>;
    return label || cmd.replace(/^date\^\d+\^[^^]*\^?/, '');
  }
  const href = target.startsWith('mailto:') ? target : safeHttp(decode(target));
  const text = label || decode(target.replace(/^mailto:/, ''));
  return href ? <a className={styles.link} href={href} target="_blank" rel="noreferrer">{text}</a> : text;
}

// emoji shortcodes, then plain text
// a shortcode as Slack draws it: the standard glyph, the workspace's image, or the text when neither is known
export function EmojiMark({ name, dir, className }: { name: string; dir: Directory; className?: string }) {
  const glyph = emoji(name);
  if (glyph) return <span className={[styles.emoji, className].filter(Boolean).join(' ')} role="img" aria-label={name}>{glyph}</span>;
  const custom = own(dir.emoji, name);
  const url = safeHttps(custom?.url);
  if (url) return <img className={[styles.customImg, className].filter(Boolean).join(' ')} src={url} alt={`:${name}:`} title={`:${name}:`} loading="lazy" referrerPolicy="no-referrer" />;
  const alias = custom?.aliasOf ? emoji(custom.aliasOf) : null;
  if (alias) return <span className={[styles.emoji, className].filter(Boolean).join(' ')} role="img" aria-label={name}>{alias}</span>;
  return <span className={styles.custom}>:{name}:</span>;
}

function emojis(text: string, dir: Directory): ReactNode[] {
  return text.split(/(:[a-z0-9_+'-]+(?:::skin-tone-\d)?:)/g).map(part => {
    const m = /^:([a-z0-9_+'-]+(?:::skin-tone-\d)?):$/.exec(part);
    return m ? <EmojiMark name={m[1]!} dir={dir} /> : part;
  });
}

const STYLE: [RegExp, (children: ReactNode) => ReactNode][] = [
  [/(^|[^\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/, c => <b>{c}</b>],
  [/(^|[^\w_])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w_])/, c => <i>{c}</i>],
  [/(^|[^\w~])~(?=\S)([^~\n]+?)(?<=\S)~(?![\w~])/, c => <s>{c}</s>],
];

// bold, italic and strike over text that holds no entity or code
function styled(text: string, dir: Directory): ReactNode[] {
  let best: { at: number; len: number; lead: string; body: string; wrap: (c: ReactNode) => ReactNode } | null = null;
  for (const [re, wrap] of STYLE) {
    const m = re.exec(text);
    if (m && (!best || m.index + m[1]!.length < best.at)) best = { at: m.index + m[1]!.length, len: m[0].length - m[1]!.length, lead: text.slice(0, m.index + m[1]!.length), body: m[2]!, wrap };
  }
  if (!best) return emojis(decode(text), dir);
  return [...emojis(decode(best.lead), dir), best.wrap(keyed(styled(best.body, dir))), ...styled(text.slice(best.at + best.len), dir)];
}

// one line: inline code first, then <entities>, then styles
export function inline(text: string, dir: Directory): ReactNode[] {
  return keyed(text.split(/(`[^`\n]+`)/g).flatMap((part): ReactNode[] => {
    if (/^`[^`\n]+`$/.test(part)) return [<code className={styles.code}>{decode(part.slice(1, -1))}</code>];
    return part.split(/(<[^<>\n]+>)/g).flatMap(bit => /^<[^<>\n]+>$/.test(bit) ? [entity(bit.slice(1, -1), dir)] : styled(bit, dir));
  }));
}

const BULLET = /^\s*(?:[•◦▪‣\-*])\s+/;
const ORDERED = /^\s*(\d+)[.)]\s+/;
const QUOTE = /^(?:&gt;|>)\s?/;

type Block = { kind: 'p' | 'ul' | 'ol' | 'quote'; lines: string[] };

function blocks(text: string): Block[] {
  const out: Block[] = [];
  for (const line of text.split('\n')) {
    const kind: Block['kind'] = QUOTE.test(line) ? 'quote' : BULLET.test(line) ? 'ul' : ORDERED.test(line) ? 'ol' : 'p';
    const body = kind === 'quote' ? line.replace(QUOTE, '') : kind === 'ul' ? line.replace(BULLET, '') : line;
    const last = out.at(-1);
    if (last && last.kind === kind && kind !== 'p') last.lines.push(body);
    else if (last && last.kind === 'p' && kind === 'p') last.lines.push(body);
    else out.push({ kind, lines: [body] });
  }
  return out;
}

const lines = (list: string[], dir: Directory) => list.map((l, i) => <Fragment key={i}>{i ? <br /> : null}{inline(l, dir)}</Fragment>);

function textBlocks(text: string, dir: Directory): ReactNode[] {
  return blocks(text).map((b, i) => {
    if (b.kind === 'ul') return <ul key={i} className={styles.list}>{b.lines.map((l, j) => <li key={j}>{inline(l, dir)}</li>)}</ul>;
    if (b.kind === 'ol') {
      const start = Number(ORDERED.exec(b.lines[0]!)?.[1] ?? 1);
      return <ol key={i} className={styles.list} start={start}>{b.lines.map((l, j) => <li key={j}>{inline(l.replace(ORDERED, ''), dir)}</li>)}</ol>;
    }
    if (b.kind === 'quote') return <blockquote key={i} className={styles.quote}>{lines(b.lines, dir)}</blockquote>;
    // blank lines inside a paragraph run keep Slack's spacing
    return <p key={i} className={styles.para}>{lines(b.lines, dir)}</p>;
  });
}

export function Mrkdwn({ text, dir }: { text: string; dir: Directory }) {
  const parts = text.split(/```/);
  return (
    <div className={styles.body}>
      {parts.map((part, i) => i % 2 === 1 && i < parts.length - 1
        ? <pre key={i} className={styles.pre}>{decode(part.replace(/^\n|\n$/g, ''))}</pre>
        : <Fragment key={i}>{textBlocks(part.replace(/^\n+|\n+$/g, ''), dir)}</Fragment>)}
    </div>
  );
}
