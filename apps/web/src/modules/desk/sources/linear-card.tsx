import { ArrowSquareOut, At, CircleHalfTilt } from '@phosphor-icons/react';
import { ButtonLink } from '../../../ui/button/button';
import { safeHttp } from '../../../lib/format/slack-text';
import type { SourceGroup } from './source-groups';
import styles from './cards.module.css';

// Linear's workflow types, coloured as Linear colours them
function statusTone(detail: string) {
  const d = detail.toLowerCase();
  if (/(done|complete|merged|shipped|released)/.test(d)) return 'var(--pr-merged)';
  if (/(cancel|duplicate|won't|wont)/.test(d)) return 'var(--text-tertiary)';
  if (/(progress|review|started|qa|testing)/.test(d)) return 'var(--tone-warn)';
  if (/(todo|backlog|triage|unstarted)/.test(d)) return 'var(--text-secondary)';
  return 'var(--source-linear)';
}

// a Linear issue as Linear shows it: identifier, title, status, then what happened on it
export function LinearCard({ group }: { group: SourceGroup }) {
  const s = group.source;
  const updates = group.sources.flatMap(x => x.updates?.length ? x.updates : x.event ? [{ event: x.event, detail: x.detail ?? '', permalink: x.permalink ?? '' }] : []);
  const unique = [...new Map(updates.map(u => [`${u.event}:${u.detail}:${u.permalink}`, u])).values()];
  const status = unique.findLast(u => u.event === 'status')?.detail;
  const href = group.href ?? safeHttp(s.permalink);
  return (
    <section className={styles.card} id={`source-${group.key}`} aria-label="Linear issue">
      <header className={styles.head}>
        <span className={styles.mark} style={{ color: 'var(--source-linear)' }}><CircleHalfTilt size={18} weight="bold" aria-hidden="true" /></span>
        <span className={styles.titleBlock}>
          <span className={styles.kicker}><span className={styles.num}>{s.identifier ?? s.label}</span></span>
          {s.title ? <span className={styles.title}>{s.title}</span> : null}
        </span>
        {href ? <ButtonLink href={href} icon={<ArrowSquareOut />} quiet>Open in Linear</ButtonLink> : null}
      </header>
      {status ? <span className={styles.state} style={{ ['--state' as string]: statusTone(status) }}><i className={styles.dot} aria-hidden="true" />{status}</span> : null}
      {unique.length > 1 || (unique.length === 1 && unique[0]!.event !== 'status') ? (
        <ul className={styles.rows} aria-label="Updates">
          {unique.map((u, i) => (
            <li key={i} className={styles.row}>
              {u.event === 'mention' ? <At size={15} weight="bold" aria-hidden="true" /> : <i className={styles.dot} style={{ ['--state' as string]: statusTone(u.detail) }} aria-hidden="true" />}
              <span>{u.event === 'mention' ? 'Mentioned you' : 'Status'}{u.detail ? <> · <b>{u.detail}</b></> : null}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
