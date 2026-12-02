import { Fragment, type ReactNode } from 'react';
import type { SlackRichElement, SlackRichInline } from '../../../lib/api/types';
import { safeHttp } from '../../../lib/format/slack-text';
import { EmojiMark, entity, type Directory } from './mrkdwn';
import styles from './slack.module.css';

// DAR-553: Slack's rich_text elements as React, so lists keep their numbers, bullets and nesting.
// Text only ever becomes React text nodes.

function mark(i: SlackRichInline, node: ReactNode): ReactNode {
  const s = i.style;
  if (!s) return node;
  if (s.code) node = <code className={styles.code}>{node}</code>;
  if (s.bold) node = <b>{node}</b>;
  if (s.italic) node = <i>{node}</i>;
  if (s.strike) node = <s>{node}</s>;
  return node;
}

function one(i: SlackRichInline, dir: Directory): ReactNode {
  switch (i.type) {
    case 'text': return mark(i, i.text ?? '');
    case 'link': {
      const href = safeHttp(i.url ?? '');
      const label = i.text || i.url || '';
      return mark(i, href ? <a className={styles.link} href={href} target="_blank" rel="noreferrer">{label}</a> : label);
    }
    case 'user': return mark(i, entity(`@${i.user_id}`, dir));
    case 'channel': return mark(i, entity(`#${i.channel_id}`, dir));
    case 'usergroup': return mark(i, entity(`!subteam^${i.usergroup_id}`, dir));
    case 'broadcast': return entity(`!${i.range}`, dir);
    case 'emoji': return i.name ? <EmojiMark name={i.name} dir={dir} /> : null;
    case 'date': return i.fallback ?? '';
    case 'color': return i.value ?? '';
    default: return null;
  }
}

// a trailing newline before a list or quote is Slack's own line break, not a blank line
const trimEnd = (list: SlackRichInline[]) => {
  const last = list.at(-1);
  return last?.type === 'text' ? [...list.slice(0, -1), { ...last, text: (last.text ?? '').replace(/\n+$/, '') }] : list;
};

function inlines(list: SlackRichInline[], dir: Directory): ReactNode {
  return trimEnd(list).map((i, k) => <Fragment key={k}>{one(i, dir)}</Fragment>);
}

const BULLETS = ['disc', 'circle', 'square'] as const;
const ORDERS = ['decimal', 'lower-alpha', 'lower-roman'] as const;

function List({ el, dir }: { el: Extract<SlackRichElement, { type: 'rich_text_list' }>; dir: Directory }) {
  const depth = el.indent ?? 0;
  const items = el.elements.map((it, k) => <li key={k}>{inlines(it.elements, dir)}</li>);
  const common = { className: styles.list, 'data-depth': depth, style: { '--depth': depth, listStyleType: (el.style === 'ordered' ? ORDERS : BULLETS)[depth % 3] } };
  return el.style === 'ordered' ? <ol {...common} start={(el.offset ?? 0) + 1}>{items}</ol> : <ul {...common}>{items}</ul>;
}

const blank = (e: SlackRichElement) => e.type === 'rich_text_section' && !trimEnd(e.elements).some(i => i.type !== 'text' || i.text);

export function RichText({ blocks, dir }: { blocks: SlackRichElement[]; dir: Directory }) {
  const out: ReactNode[] = [];
  const list = blocks.filter(e => !blank(e));
  for (let at = 0; at < list.length; at++) {
    const e = list[at]!;
    if (e.type === 'rich_text_list') {
      // consecutive lists are one nested list in Slack: draw them with no gap between
      const run = [e];
      while (list[at + 1]?.type === 'rich_text_list') run.push(list[++at] as typeof e);
      out.push(<div key={at} className={styles.listRun}>{run.map((l, k) => <List key={k} el={l} dir={dir} />)}</div>);
    } else if (e.type === 'rich_text_quote') out.push(<blockquote key={at} className={`${styles.quote} ${styles.rich}`}>{inlines(e.elements, dir)}</blockquote>);
    else if (e.type === 'rich_text_preformatted') out.push(<pre key={at} className={styles.pre}>{e.elements.map(i => i.text ?? i.url ?? '').join('')}</pre>);
    else out.push(<p key={at} className={`${styles.para} ${styles.rich}`}>{inlines(e.elements, dir)}</p>);
  }
  return <div className={styles.body}>{out}</div>;
}
