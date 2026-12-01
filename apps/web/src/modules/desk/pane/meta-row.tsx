import { ArrowLeft } from '@phosphor-icons/react';
import type { InboxItem } from '../../../lib/api/types';
import { hueOf, initials } from '../../../lib/format/hue';
import { safeHttps } from '../../../lib/format/slack-text';
import { ago, slackSeconds } from '../../../lib/format/time';
import { IconButton } from '../../../ui/button/button';
import { SourceIcon } from '../../../ui/glyphs/glyphs';
import { HoverTip } from '../../../ui/tooltip/tip';
import { ownerLine } from '../model/desk-model';
import { toneOf, type SourceGroup } from '../sources/source-groups';
import styles from './meta-row.module.css';

type Person = { key: string; name: string; avatarUrl: string | null };

// the people who wrote in the item's threads, newest voice first; Raj and Gabbar's relays are left out
function peopleOf(item: InboxItem, rajNames: Set<string>): Person[] {
  const seen = new Map<string, Person>();
  for (const m of item.messages.toSorted((a, b) => Number(b.ts) - Number(a.ts))) {
    if (m.via || m.bot) continue;
    const name = m.author?.name ?? m.userName ?? '';
    if (!name || rajNames.has(name)) continue;
    const key = m.user ?? name;
    if (!seen.has(key)) seen.set(key, { key, name, avatarUrl: safeHttps(m.author?.avatarUrl ?? null) });
  }
  return [...seen.values()];
}

// the quiet line above the topic: who owes the next move, since when and where, then the people on the right
export function MetaRow({ item, groups, rajNames, onBack }: { item: InboxItem; groups: SourceGroup[]; rajNames: Set<string>; onBack: () => void }) {
  const owner = ownerLine(item);
  const done = item.state === 'done';
  const status = owner ?? (done ? 'Closed' : item.waitingOn ? `Waiting on ${item.waitingOn.who}` : item.turnWhy ?? null);
  const tone = done ? 'done' : owner === 'Waiting on you' ? 'you' : 'other';
  const people = peopleOf(item, rajNames);
  return (
    <div className={styles.row}>
      <span className={styles.lead}>
        <span className={styles.back}><IconButton size={30} label="Back to the court" onPress={onBack}><ArrowLeft /></IconButton></span>
        {status ? <span className={styles.chip} data-tone={tone}>{status}</span> : null}
        <HoverTip className={styles.age} content={new Date(slackSeconds(item.lastActivityTs) * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}>
          <time>{ago(slackSeconds(item.lastActivityTs))}</time>
        </HoverTip>
        {groups.length ? (
          <span className={styles.sources}>
            {groups.map(g => (
              <HoverTip key={g.key} content={g.label} className={styles.source}>
                <span style={{ color: toneOf(g.source) }}><SourceIcon source={g.source} size={13} /></span>
              </HoverTip>
            ))}
          </span>
        ) : null}
      </span>
      {people.length ? (
        <HoverTip className={styles.people} content={people.map(p => p.name).join(', ')}>
          {people.slice(0, 5).map(p => p.avatarUrl
            ? <img key={p.key} className={styles.avatar} src={p.avatarUrl} alt="" referrerPolicy="no-referrer" />
            : <span key={p.key} className={styles.avatar} style={{ background: hueOf(p.name) }}>{initials(p.name)}</span>)}
          {people.length > 5 ? <span className={styles.more}>+{people.length - 5}</span> : null}
        </HoverTip>
      ) : null}
    </div>
  );
}
