import { ArrowSquareOut, ChatCircleText, CheckCircle, GitPullRequest, XCircle } from '@phosphor-icons/react';
import { ButtonLink } from '../../../ui/button/button';
import { own } from '../../../lib/format/own';
import { safeHttp } from '../../../lib/format/slack-text';
import type { SourceGroup } from './source-groups';
import styles from './cards.module.css';

const REVIEW: Record<string, { label: string; tone: string; Icon: typeof CheckCircle }> = {
  approved: { label: 'approved', tone: 'var(--pr-open)', Icon: CheckCircle },
  changes_requested: { label: 'requested changes', tone: 'var(--pr-closed)', Icon: XCircle },
  commented: { label: 'commented', tone: 'var(--text-tertiary)', Icon: ChatCircleText },
  dismissed: { label: 'dismissed', tone: 'var(--text-tertiary)', Icon: ChatCircleText },
};
const PR_TONE: Record<string, string> = { open: 'var(--pr-open)', merged: 'var(--pr-merged)', closed: 'var(--pr-closed)', draft: 'var(--text-tertiary)' };

function repoOf(group: SourceGroup) {
  const s = group.source;
  if (s.repo && s.prNumber != null) return { repo: s.repo, number: s.prNumber };
  const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(s.permalink ?? '');
  return m ? { repo: m[1]!, number: Number(m[2]) } : null;
}

// a GitHub pull request as GitHub shows it in a list: mark, repo and number, title, state, reviews
export function PrCard({ group }: { group: SourceGroup }) {
  const s = group.source;
  const pr = repoOf(group);
  const reviews = group.sources.flatMap(x => x.reviews?.length ? x.reviews : x.author && x.state ? [{ reviewId: x.reviewId ?? x.id, author: x.author, state: x.state, permalink: x.permalink ?? '' }] : []);
  const unique = [...new Map(reviews.map(r => [r.reviewId, r])).values()];
  const prState = s.prState;
  const href = pr ? `https://github.com/${pr.repo}/pull/${pr.number}` : group.href;
  return (
    <section className={styles.card} id={`source-${group.key}`} aria-label="GitHub pull request">
      <header className={styles.head}>
        <span className={styles.mark} style={{ color: own(PR_TONE, prState) ?? 'var(--pr-open)' }}><GitPullRequest size={18} weight="bold" aria-hidden="true" /></span>
        <span className={styles.titleBlock}>
          <span className={styles.kicker}>{pr ? <>{pr.repo} <span className={styles.num}>#{pr.number}</span></> : s.label}</span>
          {s.title ? <span className={styles.title}>{s.title}</span> : null}
        </span>
        {href && safeHttp(href) ? <ButtonLink href={safeHttp(href)!} icon={<ArrowSquareOut />} quiet>Open on GitHub</ButtonLink> : null}
      </header>
      {prState ? <span className={styles.state} style={{ ['--state' as string]: own(PR_TONE, prState) ?? 'var(--text-tertiary)' }}><GitPullRequest weight="bold" aria-hidden="true" />{prState}</span> : null}
      {unique.length ? (
        <ul className={styles.rows} aria-label="Reviews">
          {unique.map(r => {
            const v = own(REVIEW, r.state.toLowerCase()) ?? { label: r.state.toLowerCase(), tone: 'var(--text-tertiary)', Icon: ChatCircleText };
            const link = safeHttp(r.permalink);
            return (
              <li key={r.reviewId} className={styles.row}>
                <v.Icon size={15} weight="fill" style={{ color: v.tone }} aria-hidden="true" />
                <span><b>{r.author}</b> {v.label}</span>
                {link ? <a className={styles.rowLink} href={link} target="_blank" rel="noreferrer">View</a> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
