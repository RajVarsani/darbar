import { useEffect, useMemo, useRef } from 'react';
import type { InboxItem } from '../../../lib/api/types';
import { EmptyState } from '../../../ui/empty-state/empty-state';
import { LinearCard } from './linear-card';
import type { Directory } from './mrkdwn';
import { PrCard } from './pr-card';
import { SlackThread } from './slack-thread';
import type { SourceGroup } from './source-groups';
import styles from './sources.module.css';

type Props = { item: InboxItem; groups: SourceGroup[]; names: Record<string, string>; rajNames: Set<string> };

// every source of the item, once, each drawn the way its own app draws it
export function SourceViews({ item, groups, names, rajNames }: Props) {
  const log = useRef<HTMLDivElement>(null);
  const dir = useMemo<Directory>(() => {
    const self = new Set(Object.entries(names).filter(([, n]) => rajNames.has(n)).map(([id]) => id));
    for (const [id, u] of Object.entries(item.users ?? {})) if (rajNames.has(u.name)) self.add(id);
    return { users: item.users ?? {}, channels: item.channels ?? {}, names, self };
  }, [item.users, item.channels, names, rajNames]);
  useEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [item.id, item.messages.length]);

  if (!groups.length) return <EmptyState title="No sources">This item has no linked thread, PR or issue.</EmptyState>;
  const cards = groups.filter(g => g.kind === 'github' || g.kind === 'linear' || g.kind === 'other');
  const threads = groups.filter(g => g.kind === 'slack');
  return (
    <div className={styles.views} ref={log} tabIndex={0} aria-label="Sources">
      {cards.length ? (
        <div className={styles.cards}>
          {cards.map(g => g.kind === 'github' ? <PrCard key={g.key} group={g} /> : <LinearCard key={g.key} group={g} />)}
        </div>
      ) : null}
      {threads.map(g => <SlackThread key={g.key} group={g} dir={dir} />)}
    </div>
  );
}
