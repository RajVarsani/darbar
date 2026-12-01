import { useEffect, useMemo, useRef } from 'react';
import { ArrowUpRight } from '@phosphor-icons/react';
import type { InboxItem } from '../../../lib/api/types';
import { slackText, safeHttp } from '../../../lib/format/slack-text';
import { slackSeconds, stamp } from '../../../lib/format/time';
import { ButtonLink } from '../../../ui/button/button';
import { EmptyState } from '../../../ui/empty-state/empty-state';
import { SourceGlyph } from '../../../ui/glyphs/glyphs';
import { groupMessages } from './group-messages';
import styles from './detail.module.css';

type Props = { item: InboxItem; names: Record<string, string> };

export function MessageLog({ item, names }: Props) {
  const groups = useMemo(() => groupMessages(item.messages, item.sources), [item.messages, item.sources]);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [item.id, item.messages.length]);

  if (!groups.length) {
    const nonSlack = item.sources.filter(s => s.kind !== 'slack');
    if (nonSlack.length) {
      return (
        <div className={styles.log}>
          {nonSlack.map(s => {
            const href = safeHttp(s.permalink);
            return (
              <div key={s.id} className={styles.event}>
                <SourceGlyph source={s} size={48} />
                <span className={styles.eventBody}>
                  <span className={styles.eventKind}>{s.kind === 'linear' ? 'Linear' : s.kind === 'github' ? 'GitHub' : s.kind}{s.event ? `, ${s.event}` : ''}</span>
                  <span className={styles.eventText}>{s.identifier ? `${s.identifier} ${s.detail ?? ''}` : s.label}</span>
                </span>
                {href ? <ButtonLink href={href} icon={<ArrowUpRight />}>Open</ButtonLink> : null}
              </div>
            );
          })}
        </div>
      );
    }
    return <EmptyState title="No retained messages">Open the Slack source to read the conversation.</EmptyState>;
  }

  return (
    <div className={styles.log} ref={log} tabIndex={0} aria-label="Messages">
      {groups.map(g => (
        <section key={g.key} className={styles.group} data-own={g.via || g.author === 'Raj' ? '' : undefined}>
          {g.newSource && g.source ? <p className={styles.sourceRule}><span>{g.source.label}</span></p> : null}
          <div className={styles.groupBody}>
            <header className={styles.groupHead}>
              <b>{g.author}</b>
              {g.via && !(g.via === 'raj' && g.author === 'Raj') ? <span className={styles.via}>via {g.via === 'raj' ? 'Raj' : 'Gabbar'}</span> : null}
              <time>{stamp(slackSeconds(g.messages[0]!.ts))}</time>
            </header>
            {g.messages.map(m => <p key={m.ts} className={styles.text}>{slackText(m.text, names)}</p>)}
          </div>
        </section>
      ))}
    </div>
  );
}
