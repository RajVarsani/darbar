import { ArrowSquareOut, NotePencil, CheckCircle, Circle, GitCommit, GitMerge, GitPullRequest, ArrowsClockwise, XCircle, Eye, Prohibit } from '@phosphor-icons/react';
import useSWR from 'swr';
import { fetcher } from '../../../../lib/api/fetcher';
import type { InboxItem, PrDetail, PrPerson, PrReviewState, PrReviewThread, PrTimelineEntry } from '../../../../lib/api/types';
import { initials, hueOf } from '../../../../lib/format/hue';
import { own } from '../../../../lib/format/own';
import { safeHttp, safeHttps } from '../../../../lib/format/slack-text';
import { ago, isoSeconds, stamp } from '../../../../lib/format/time';
import { ButtonLink } from '../../../../ui/button/button';
import { HoverTip } from '../../../../ui/tooltip/tip';
import type { SourceGroup } from '../source-groups';
import { Markdown } from '../../../../ui/markdown/markdown';
import styles from './pr.module.css';

type State = PrDetail['pr']['state'];
const STATE: Record<State, { label: string; Icon: typeof GitPullRequest }> = {
  open: { label: 'Open', Icon: GitPullRequest },
  draft: { label: 'Draft', Icon: NotePencil },
  merged: { label: 'Merged', Icon: GitMerge },
  closed: { label: 'Closed', Icon: GitPullRequest },
};
const REVIEW: Record<PrReviewState, { text: string; Icon: typeof CheckCircle; tone: string }> = {
  approved: { text: 'approved these changes', Icon: CheckCircle, tone: 'open' },
  changes_requested: { text: 'requested changes', Icon: XCircle, tone: 'closed' },
  commented: { text: 'reviewed', Icon: Eye, tone: 'muted' },
  dismissed: { text: 'had a review dismissed', Icon: Prohibit, tone: 'muted' },
  pending: { text: 'started a review', Icon: Eye, tone: 'muted' },
};

const when = (iso: string) => iso ? <HoverTip className={styles.time} content={stamp(isoSeconds(iso))}><time>{ago(isoSeconds(iso))} ago</time></HoverTip> : null;

function Avatar({ who, size = 32 }: { who: PrPerson | null; size?: number }) {
  const login = who?.login ?? 'ghost';
  const src = safeHttps(who?.avatarUrl);
  return src
    ? <img className={styles.avatar} src={src} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" />
    : <span className={styles.avatar} style={{ width: size, height: size, background: hueOf(login) }} aria-hidden="true">{initials(login)}</span>;
}

const Login = ({ who }: { who: PrPerson | null }) => <b className={styles.login}>{who?.login ?? 'ghost'}</b>;

// a review comment block: file path, the diff hunk with +/- lines, then the comments
function Thread({ t }: { t: PrReviewThread }) {
  const hunk = t.comments[0]?.diffHunk ?? '';
  const lines = hunk.split('\n').slice(-8);
  return (
    <div className={styles.thread} data-resolved={t.resolved || undefined}>
      <div className={styles.threadPath}>
        <span>{t.path}</span>
        {t.outdated ? <span className={styles.flag}>Outdated</span> : null}
        {t.resolved ? <span className={styles.flag}>Resolved</span> : null}
      </div>
      {hunk ? (
        <pre className={styles.hunk}>
          {lines.map((l, i) => <span key={i} className={styles.hunkLine} data-kind={l.startsWith('@@') ? 'hunk' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : undefined}>{l || ' '}</span>)}
        </pre>
      ) : null}
      {t.comments.map(c => (
        <div key={c.id} className={styles.threadComment}>
          <div className={styles.threadHead}><Avatar who={c.author} size={20} /><Login who={c.author} />{when(c.createdAt)}</div>
          <Markdown text={c.body} />
        </div>
      ))}
    </div>
  );
}

function Box({ who, verb, at, body, children }: { who: PrPerson | null; verb: string; at: string; body?: string; children?: React.ReactNode }) {
  return (
    <div className={styles.entry}>
      <span className={styles.gutter}><Avatar who={who} /></span>
      <div className={styles.box}>
        <div className={styles.boxHead}><Login who={who} /> <span className={styles.verb}>{verb}</span> {when(at)}</div>
        {body?.trim() ? <div className={styles.boxBody}><Markdown text={body} /></div> : null}
        {children}
      </div>
    </div>
  );
}

function Event({ icon, tone, children }: { icon: React.ReactNode; tone?: string; children: React.ReactNode }) {
  return (
    <div className={styles.event}>
      <span className={styles.badge} data-tone={tone}>{icon}</span>
      <span className={styles.eventText}>{children}</span>
    </div>
  );
}

function Entry({ e }: { e: PrTimelineEntry }) {
  switch (e.type) {
    case 'comment': return <Box who={e.author} verb="commented" at={e.at} body={e.body} />;
    case 'review': {
      const r = own(REVIEW, e.state) ?? REVIEW.commented;
      return (
        <>
          <Event icon={<r.Icon weight="fill" />} tone={r.tone}><Avatar who={e.author} size={20} /><Login who={e.author} /> {r.text} {when(e.at)}</Event>
          {e.body.trim() || e.threads.length ? (
            <div className={styles.reviewBody}>
              {e.body.trim() ? <div className={styles.box}><div className={styles.boxBody}><Markdown text={e.body} /></div></div> : null}
              {e.threads.map(t => <Thread key={t.id} t={t} />)}
            </div>
          ) : null}
        </>
      );
    }
    case 'review_threads': return <div className={styles.reviewBody}>{e.threads.map(t => <Thread key={t.id} t={t} />)}</div>;
    case 'commit': {
      const href = safeHttp(e.url);
      return (
        <Event icon={<GitCommit weight="bold" />}>
          <Avatar who={e.author} size={20} />
          <span className={styles.commitMsg}>{e.message.split('\n')[0]}</span>
          {href ? <a className={styles.sha} href={href} target="_blank" rel="noreferrer">{e.sha.slice(0, 7)}</a> : <span className={styles.sha}>{e.sha.slice(0, 7)}</span>}
        </Event>
      );
    }
    case 'force_push': return <Event icon={<ArrowsClockwise weight="bold" />}><Login who={e.actor} /> force-pushed {e.before ? <code className={styles.sha}>{e.before.slice(0, 7)}</code> : null}{e.after ? <> to <code className={styles.sha}>{e.after.slice(0, 7)}</code></> : null} {when(e.at)}</Event>;
    case 'merged': return <Event icon={<GitMerge weight="bold" />} tone="merged"><Login who={e.actor} /> merged {e.commit ? <>commit <code className={styles.sha}>{e.commit.slice(0, 7)}</code></> : 'this pull request'} {when(e.at)}</Event>;
    case 'closed': return <Event icon={<XCircle weight="fill" />} tone="closed"><Login who={e.actor} /> closed this {when(e.at)}</Event>;
    case 'reopened': return <Event icon={<GitPullRequest weight="bold" />} tone="open"><Login who={e.actor} /> reopened this {when(e.at)}</Event>;
    case 'ready_for_review': return <Event icon={<Eye weight="bold" />}><Login who={e.actor} /> marked this pull request as ready for review {when(e.at)}</Event>;
    case 'converted_to_draft': return <Event icon={<NotePencil weight="bold" />}><Login who={e.actor} /> marked this pull request as draft {when(e.at)}</Event>;
    default: return null;
  }
}

function Checks({ checks }: { checks: NonNullable<PrDetail['checks']> }) {
  const runs = checks.runs;
  if (!runs.length) return null;
  const failed = runs.filter(r => r.conclusion && /failure|timed_out|cancelled|action_required/i.test(r.conclusion)).length;
  const pending = runs.filter(r => !r.conclusion && !/completed/i.test(r.status)).length;
  const tone = failed ? 'closed' : pending ? 'pending' : 'open';
  const summary = failed ? 'Some checks were not successful' : pending ? 'Some checks haven’t completed yet' : 'All checks have passed';
  return (
    <div className={styles.checks}>
      <div className={styles.checksHead} data-tone={tone}>
        {failed ? <XCircle weight="fill" /> : pending ? <Circle weight="bold" /> : <CheckCircle weight="fill" />}
        <span><b>{summary}</b><small>{runs.length} check{runs.length === 1 ? '' : 's'}{checks.total > runs.length ? ` of ${checks.total}` : ''}</small></span>
      </div>
      <ul className={styles.runs}>
        {runs.map((r, i) => {
          const ok = r.conclusion && /success|neutral|skipped/i.test(r.conclusion);
          const bad = r.conclusion && !ok;
          const href = safeHttp(r.url);
          return (
            <li key={i} data-tone={bad ? 'closed' : ok ? 'open' : 'pending'}>
              {bad ? <XCircle weight="fill" /> : ok ? <CheckCircle weight="fill" /> : <Circle weight="bold" />}
              <span className={styles.runName}>{r.name}</span>
              <span className={styles.runState}>{(r.conclusion ?? r.status).toLowerCase().replace(/_/g, ' ')}</span>
              {href ? <a href={href} target="_blank" rel="noreferrer">Details</a> : <span />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// GitHub's PR Conversation page: header, the opening body, the timeline, then the checks box.
// Until DAR-508's route answers, it draws what the item already knows (title, state, reviews).
export function PrView({ item, group }: { item: InboxItem; group: SourceGroup }) {
  const s = group.source;
  const key = `/desk/items/${encodeURIComponent(item.id)}/sources/${encodeURIComponent(s.id)}/pr`;
  const { data, error, isLoading } = useSWR<PrDetail>(key, fetcher, { revalidateOnFocus: false, shouldRetryOnError: false });
  const pr = data?.pr;
  const repo = pr?.repo ?? s.repo ?? '';
  const number = pr?.number ?? s.prNumber;
  const state: State = pr?.state ?? (s.prState as State | undefined) ?? 'open';
  const st = own(STATE, state) ?? STATE.open;
  const title = pr?.title ?? s.title ?? group.label;
  const href = safeHttp(pr?.url) ?? (repo && number != null ? `https://github.com/${repo}/pull/${number}` : group.href);
  const commits = (data?.timeline ?? []).filter(e => e.type === 'commit').length;
  const fallbackReviews = group.sources.flatMap(x => x.reviews ?? (x.author && x.state ? [{ reviewId: x.reviewId ?? x.id, author: x.author, state: x.state, permalink: x.permalink ?? '' }] : []));

  return (
    <article className={styles.pr} aria-label={`Pull request ${repo}#${number}`}>
      <header className={styles.head}>
        <h3 className={styles.title}>{title} {number != null ? <span className={styles.number}>#{number}</span> : null}</h3>
        <div className={styles.sub}>
          <span className={styles.state} data-state={state}><st.Icon weight="bold" aria-hidden="true" />{st.label}</span>
          {pr ? (
            <span className={styles.summary}>
              <Login who={pr.author} /> {state === 'merged' ? 'merged' : 'wants to merge'} {commits ? `${commits} commit${commits === 1 ? '' : 's'}` : 'commits'} into <code className={styles.branch}>{pr.base}</code> from <code className={styles.branch}>{pr.head}</code>
            </span>
          ) : <span className={styles.summary}>{repo}</span>}
          {href ? <span className={styles.open}><ButtonLink href={href} icon={<ArrowSquareOut />} quiet>GitHub</ButtonLink></span> : null}
        </div>
        {pr ? (
          <div className={styles.stats}>
            <span className={styles.add}>+{pr.additions.toLocaleString()}</span>
            <span className={styles.del}>−{pr.deletions.toLocaleString()}</span>
            <span>{pr.changedFiles} file{pr.changedFiles === 1 ? '' : 's'} changed</span>
            {(pr.labels ?? []).map(l => <span key={l.name} className={styles.label}>{l.name}</span>)}
          </div>
        ) : null}
      </header>

      {pr ? (
        <div className={styles.timeline}>
          <Box who={pr.author} verb="commented" at={pr.createdAt} body={pr.body || '_No description provided._'} />
          {(data?.timeline ?? []).filter(e => !(pr.merged && e.type === 'closed')).map((e, i) => <Entry key={'id' in e ? e.id : `${e.type}-${i}`} e={e} />)}
          {data?.truncated && Object.values(data.truncated).some(Boolean) && href ? <p className={styles.more}>Older activity is on <a href={href} target="_blank" rel="noreferrer">GitHub</a>.</p> : null}
          {data?.checks ? <Checks checks={data.checks} /> : null}
        </div>
      ) : (
        <div className={styles.timeline}>
          {fallbackReviews.map(r => {
            const v = own(REVIEW, r.state.toLowerCase() as PrReviewState) ?? REVIEW.commented;
            return <Event key={r.reviewId} icon={<v.Icon weight="fill" />} tone={v.tone}><Login who={{ login: r.author, avatarUrl: null }} /> {v.text}</Event>;
          })}
          <p className={styles.more}>{isLoading ? 'Loading the conversation…' : error ? 'The full conversation is not available yet. Open it on GitHub.' : null}</p>
        </div>
      )}
    </article>
  );
}

