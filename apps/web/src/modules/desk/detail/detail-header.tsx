import { ArrowUpRight } from '@phosphor-icons/react';
import { Link } from 'wouter';
import type { InboxItem, OrchestratorRef } from '../../../lib/api/types';
import { slackLink, slackText, safeHttp } from '../../../lib/format/slack-text';
import { slackSeconds, stamp } from '../../../lib/format/time';
import styles from './detail.module.css';

type Props = { item: InboxItem; orchestrators: OrchestratorRef[]; names: Record<string, string> };

export function DetailHeader({ item, orchestrators, names }: Props) {
  const orch = orchestrators.find(o => o.prefix === item.project);
  return (
    <header className={styles.head}>
      <h2 className={styles.title} data-long={item.title.length > 110 || undefined}>{slackText(item.title, names)}</h2>
      {item.summary && item.summary !== item.title ? <p className={styles.summary}>{slackText(item.summary, names)}</p> : null}
      {item.why ? <p className={styles.why}>{item.why}</p> : null}
      <div className={styles.chips}>
        {item.project ? (
          orch ? (
            <Link href={`/o/${orch.prefix}`} className={styles.chip} title={orch.name}>
              <span>{orch.name}</span>
              {item.taskRef ? <span className={styles.chipMono}>{item.taskRef}</span> : null}
            </Link>
          ) : <span className={styles.chip}><span className={styles.chipMono}>{item.taskRef ?? item.project}</span></span>
        ) : null}
        {item.sources.map(s => {
          const href = s.kind === 'slack' ? slackLink(s.permalink) : safeHttp(s.permalink);
          const body = <><span>{s.label}</span>{href ? <ArrowUpRight aria-hidden="true" /> : null}</>;
          return href
            ? <a key={s.id} className={styles.chip} href={href} target="_blank" rel="noreferrer" title={s.fromTs ? stamp(slackSeconds(s.fromTs)) : s.label}>{body}</a>
            : <span key={s.id} className={styles.chip}>{body}</span>;
        })}
      </div>
    </header>
  );
}
