import { useMemo, useState, type ReactNode, type Ref } from 'react';
import { errorText } from '../../../lib/api/client';
import { setReaction } from '../../../lib/api/slack-actions';
import type { InboxItem, ItemMessage, SlackReaction } from '../../../lib/api/types';
import type { Directory } from '../sources/mrkdwn';
import { SlackThread } from '../sources/slack-thread';
import type { SourceGroup } from '../sources/source-groups';
import { SlackComposer } from './composer/slack-composer';
import styles from './slack-actions.module.css';

type Props = { item: InboxItem; group: SourceGroup; dir: Directory; head?: ReactNode; scrollRef?: Ref<HTMLDivElement>; scrollClass?: string };

// a Slack thread Raj can act on: his posts show at once, his reactions toggle in place, then the inbox refresh takes over
export function LiveThread({ item, group, dir, head, scrollRef, scrollClass }: Props) {
  const [posted, setPosted] = useState<ItemMessage[]>([]);
  const [overrides, setOverrides] = useState<Record<string, SlackReaction[]>>({});
  const [error, setError] = useState<string | null>(null);
  const self = [...dir.self][0] ?? null;

  const view = useMemo<SourceGroup>(() => {
    const known = new Set(group.messages.map(m => m.ts));
    const messages = [...group.messages, ...posted.filter(m => !known.has(m.ts))]
      .map(m => (Object.hasOwn(overrides, m.ts) ? { ...m, reactions: overrides[m.ts] } : m))
      .toSorted((a, b) => Number(a.ts) - Number(b.ts));
    return { ...group, messages };
  }, [group, posted, overrides]);

  function react(m: ItemMessage, name: string, on: boolean) {
    if (!self) return;
    const before = m.reactions ?? [];
    const has = before.find(r => r.name === name);
    const users = (has?.users ?? []).filter(u => u !== self);
    const next = on
      ? (has ? before.map(r => r.name === name ? { ...r, users: [...users, self], count: users.length + 1 } : r) : [...before, { name, users: [self], count: 1 }])
      : before.map(r => r.name === name ? { ...r, users, count: users.length } : r).filter(r => (r.count ?? r.users.length) > 0);
    if (on && has?.users.includes(self)) return;
    setError(null);
    setOverrides(o => ({ ...o, [m.ts]: next }));
    setReaction(on, { itemId: item.id, sourceKey: group.key, ts: m.ts, name })
      .then(res => { if (Array.isArray(res?.reactions)) setOverrides(o => ({ ...o, [m.ts]: res.reactions! })); })
      .catch(e => { setOverrides(o => ({ ...o, [m.ts]: before })); setError(errorText(e)); });
  }

  return (
    <div className={styles.live}>
      <div className={scrollClass} ref={scrollRef}>
        {head}
        <SlackThread group={view} dir={dir} onReact={self ? react : undefined} />
      </div>
      {error ? <p className={styles.error} data-inline="" role="alert">{error}</p> : null}
      <SlackComposer item={item} group={group} names={dir.names} onPosted={m => setPosted(p => [...p, m])} />
    </div>
  );
}
