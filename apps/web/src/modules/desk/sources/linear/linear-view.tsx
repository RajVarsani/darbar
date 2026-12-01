import { ArrowSquareOut, CalendarBlank, GitPullRequest, Paperclip, Tag, Timer, UserCircle } from '@phosphor-icons/react';
import useSWR from 'swr';
import { fetcher } from '../../../../lib/api/fetcher';
import type { InboxItem, LinChange, LinIssueRef, LinPerson, LinState, LinearDetail, LinearIssueDetail, LinearProjectDetail } from '../../../../lib/api/types';
import { hueOf, initials } from '../../../../lib/format/hue';
import { own } from '../../../../lib/format/own';
import { safeHttp, safeHttps } from '../../../../lib/format/slack-text';
import { ago, isoSeconds, stamp } from '../../../../lib/format/time';
import { ButtonLink } from '../../../../ui/button/button';
import { HoverTip } from '../../../../ui/tooltip/tip';
import { LinearCard } from '../linear-card';
import { Markdown } from '../../../../ui/markdown/markdown';
import type { SourceGroup } from '../source-groups';
import { PriorityIcon, StateIcon, hex } from './linear-glyphs';
import styles from './linear.module.css';

const when = (iso: string | null | undefined) => iso ? <HoverTip className={styles.time} content={stamp(isoSeconds(iso))}><time>{ago(isoSeconds(iso))} ago</time></HoverTip> : null;
const dayLabel = (d: string | null | undefined) => d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;

function Avatar({ who, size = 20 }: { who: LinPerson | null | undefined; size?: number }) {
  if (!who) return <UserCircle size={size} className={styles.nobody} aria-label="Unassigned" />;
  const src = safeHttps(who.avatarUrl);
  return src
    ? <img className={styles.avatar} src={src} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" />
    : <span className={styles.avatar} style={{ width: size, height: size, background: hueOf(who.name), fontSize: Math.round(size * 0.42) }} aria-hidden="true">{initials(who.name)}</span>;
}

const Label = ({ name, color }: { name: string; color: string | null }) => (
  <span className={styles.label}><i style={{ background: hex(color) }} aria-hidden="true" />{name}</span>
);

function Prop({ k, children }: { k: string; children: React.ReactNode }) {
  return <><dt>{k}</dt><dd>{children}</dd></>;
}

function IssueRow({ i }: { i: LinIssueRef }) {
  const href = safeHttp(i.url);
  const body = (
    <>
      <StateIcon state={i.state} />
      <span className={styles.rowId}>{i.identifier}</span>
      <span className={styles.rowTitle}>{i.title}</span>
      <Avatar who={i.assignee} size={18} />
    </>
  );
  return <li>{href ? <a className={styles.row} href={href} target="_blank" rel="noreferrer">{body}</a> : <span className={styles.row}>{body}</span>}</li>;
}

// one history entry in Linear's words: "Linus changed status from In Progress to Review"
function change(c: LinChange): React.ReactNode {
  const st = (s: LinState | null) => s ? <span className={styles.inline}><StateIcon state={s} size={12} />{s.name}</span> : <b>none</b>;
  switch (c.field) {
    case 'state': return <>changed status from {st(c.from)} to {st(c.to)}</>;
    case 'assignee': return c.to ? <>assigned to <b>{c.to.name}</b></> : <>removed assignee <b>{c.from?.name}</b></>;
    case 'priority': return <>set priority to <b>{c.to ?? 'No priority'}</b></>;
    case 'labels': return <>{c.added.length ? <>added {c.added.map(l => <Label key={l.name} {...l} />)}</> : null}{c.added.length && c.removed.length ? ' and ' : null}{c.removed.length ? <>removed {c.removed.map(l => <Label key={l.name} {...l} />)}</> : null}</>;
    case 'estimate': return <>set estimate to <b>{c.to ?? 'none'}</b></>;
    case 'dueDate': return c.to ? <>set due date to <b>{dayLabel(c.to)}</b></> : <>removed the due date</>;
    case 'title': return <>changed the title to <b>{c.to}</b></>;
    case 'project': return c.to ? <>moved to project <b>{c.to}</b></> : <>removed from project <b>{c.from}</b></>;
    case 'cycle': return c.to ? <>moved to <b>{c.to}</b></> : <>removed from <b>{c.from}</b></>;
    case 'parent': return c.to ? <>made a sub-issue of <b>{c.to}</b></> : <>removed parent <b>{c.from}</b></>;
    case 'archived': return <>archived the issue</>;
    default: return null;
  }
}

function IssueView({ d }: { d: LinearIssueDetail }) {
  const href = safeHttp(d.url);
  const cycle = d.cycle ? (d.cycle.name || (d.cycle.number != null ? `Cycle ${d.cycle.number}` : null)) : null;
  return (
    <article className={styles.view} aria-label={`Linear issue ${d.identifier}`}>
      <div className={styles.crumbs}>
        {d.team ? <span>{d.team.name}</span> : null}
        {d.project ? <><span className={styles.sep}>›</span><span>{d.project.name}</span></> : null}
        <span className={styles.sep}>›</span><span className={styles.ident}>{d.identifier}</span>
        {href ? <span className={styles.open}><ButtonLink href={href} icon={<ArrowSquareOut />} quiet>Linear</ButtonLink></span> : null}
      </div>
      <h3 className={styles.title}>{d.title}</h3>
      {d.parent ? <p className={styles.parent}>Sub-issue of <StateIcon state={d.parent.state} size={12} /> <span className={styles.ident}>{d.parent.identifier}</span> {d.parent.title}</p> : null}

      <dl className={styles.props}>
        <Prop k="Status"><span className={styles.inline}><StateIcon state={d.state} />{d.state?.name ?? 'Unknown'}</span></Prop>
        {d.priority ? <Prop k="Priority"><span className={styles.inline}><PriorityIcon value={d.priority.value} />{d.priority.label ?? 'No priority'}</span></Prop> : null}
        <Prop k="Assignee"><span className={styles.inline}><Avatar who={d.assignee} />{d.assignee?.name ?? 'Unassigned'}</span></Prop>
        {d.labels?.length ? <Prop k="Labels"><span className={styles.labels}>{d.labels.map(l => <Label key={l.name} {...l} />)}</span></Prop> : null}
        {d.project ? <Prop k="Project"><span className={styles.inline}><span className={styles.projDot} aria-hidden="true" />{d.project.name}</span></Prop> : null}
        {cycle ? <Prop k="Cycle"><span className={styles.inline}><Timer aria-hidden="true" />{cycle}{d.cycle?.endsAt ? <span className={styles.muted}> · ends {new Date(d.cycle.endsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span> : null}</span></Prop> : null}
        {d.estimate != null ? <Prop k="Estimate"><span className={styles.inline}><Tag aria-hidden="true" />{d.estimate} point{d.estimate === 1 ? '' : 's'}</span></Prop> : null}
        {d.dueDate ? <Prop k="Due date"><span className={styles.inline}><CalendarBlank aria-hidden="true" />{dayLabel(d.dueDate)}</span></Prop> : null}
      </dl>

      {d.description.trim() ? <div className={styles.desc}><Markdown text={d.description} /></div> : <p className={styles.muted}>No description.</p>}

      {d.children?.length ? (
        <section className={styles.block}>
          <h4>Sub-issues <span className={styles.count}>{d.children.filter(c => c.state?.type === 'completed').length}/{d.children.length}</span></h4>
          <ul className={styles.rows}>{d.children.map(c => <IssueRow key={c.identifier} i={c} />)}</ul>
        </section>
      ) : null}

      {d.linkedPrs?.length || d.attachments?.some(a => !d.linkedPrs?.some(p => p.url === a.url)) ? (
        <section className={styles.block}>
          <h4>Links</h4>
          <ul className={styles.rows}>
            {(d.linkedPrs ?? []).map(p => (
              <li key={p.url}><a className={styles.row} href={safeHttp(p.url) ?? undefined} target="_blank" rel="noreferrer">
                <GitPullRequest className={styles.prIcon} aria-hidden="true" /><span className={styles.rowTitle}>{p.title}</span><span className={styles.rowId}>{p.repo.split('/').pop()}#{p.number}</span>
              </a></li>
            ))}
            {(d.attachments ?? []).filter(a => !d.linkedPrs?.some(p => p.url === a.url)).map(a => (
              <li key={a.id}><a className={styles.row} href={safeHttp(a.url) ?? undefined} target="_blank" rel="noreferrer">
                <Paperclip aria-hidden="true" /><span className={styles.rowTitle}>{a.title}</span><span className={styles.rowId}>{a.subtitle ?? ''}</span>
              </a></li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className={styles.block}>
        <h4>Activity</h4>
        <ol className={styles.activity}>
          {d.createdAt ? <li className={styles.hist}><Avatar who={d.creator} size={16} /><span><b>{d.creator?.name ?? 'Someone'}</b> created the issue</span>{when(d.createdAt)}</li> : null}
          {(d.timeline ?? []).map(e => e.type === 'history' ? (
            e.changes.map((c, i) => (
              <li key={`${e.id}-${i}`} className={styles.hist}><Avatar who={e.actor} size={16} /><span><b>{e.actor?.name ?? 'Linear'}</b> {change(c)}</span>{i === 0 ? when(e.at) : <span />}</li>
            ))
          ) : (
            <li key={e.id} className={styles.comment}>
              <div className={styles.commentHead}><Avatar who={e.author} /><b>{e.author?.name ?? 'Someone'}</b>{when(e.at)}{e.editedAt ? <span className={styles.muted}>(edited)</span> : null}</div>
              <Markdown text={e.body} />
              {e.replies.length ? (
                <ol className={styles.replies}>
                  {e.replies.map(r => (
                    <li key={r.id}><div className={styles.commentHead}><Avatar who={r.author} size={18} /><b>{r.author?.name ?? 'Someone'}</b>{when(r.at)}</div><Markdown text={r.body} /></li>
                  ))}
                </ol>
              ) : null}
            </li>
          ))}
        </ol>
      </section>
    </article>
  );
}

const HEALTH = { onTrack: 'On track', atRisk: 'At risk', offTrack: 'Off track' } as const;
const GROUP_ORDER = ['triage', 'started', 'unstarted', 'backlog', 'completed', 'canceled'];

function ProjectView({ d }: { d: LinearProjectDetail }) {
  const href = safeHttp(d.url);
  const pct = Math.round(d.progress * 100);
  const groups = new Map<string, LinIssueRef[]>();
  for (const i of d.issues ?? []) {
    const k = `${i.state?.type ?? 'unstarted'}|${i.state?.name ?? 'No status'}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const ordered = [...groups.entries()].toSorted(([a], [b]) => GROUP_ORDER.indexOf(a.split('|')[0]!) - GROUP_ORDER.indexOf(b.split('|')[0]!));
  const latest = d.updates?.toSorted((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))[0];
  return (
    <article className={styles.view} aria-label={`Linear project ${d.name}`}>
      <div className={styles.crumbs}>
        {d.teams?.length ? <span>{d.teams.map(t => t.name).join(', ')}</span> : null}
        <span className={styles.sep}>›</span><span>Projects</span>
        {href ? <span className={styles.open}><ButtonLink href={href} icon={<ArrowSquareOut />} quiet>Linear</ButtonLink></span> : null}
      </div>
      <h3 className={styles.title}><span className={styles.projIcon} style={{ background: hex(d.color, 'var(--source-linear)') }} aria-hidden="true" />{d.name}</h3>
      {d.description ? <p className={styles.summary}>{d.description}</p> : null}

      <dl className={styles.props}>
        <Prop k="Status"><span className={styles.inline}><StateIcon state={d.status} />{d.status?.name ?? 'No status'}</span></Prop>
        {d.health ? <Prop k="Health"><span className={styles.health} data-health={d.health}>{own(HEALTH, d.health)}</span></Prop> : null}
        <Prop k="Lead"><span className={styles.inline}><Avatar who={d.lead} />{d.lead?.name ?? 'No lead'}</span></Prop>
        {d.members?.length ? <Prop k="Members"><span className={styles.stack}>{d.members.slice(0, 8).map(m => <HoverTip key={m.name} content={m.name}><Avatar who={m} /></HoverTip>)}</span></Prop> : null}
        {d.startDate || d.targetDate ? <Prop k="Dates"><span className={styles.inline}><CalendarBlank aria-hidden="true" />{dayLabel(d.startDate) ?? '…'} → {dayLabel(d.targetDate) ?? 'no target'}</span></Prop> : null}
        <Prop k="Progress"><span className={styles.progress}><span className={styles.bar}><i style={{ width: `${pct}%` }} /></span>{pct}%</span></Prop>
      </dl>

      {latest ? (
        <section className={styles.update} data-health={latest.health ?? undefined}>
          <div className={styles.commentHead}>
            {latest.health ? <span className={styles.health} data-health={latest.health}>{own(HEALTH, latest.health)}</span> : null}
            <Avatar who={latest.author} /><b>{latest.author?.name ?? 'Someone'}</b>{when(latest.createdAt)}
          </div>
          <Markdown text={latest.body} />
        </section>
      ) : null}

      {d.content.trim() ? <div className={styles.desc}><Markdown text={d.content} /></div> : null}

      {d.milestones?.length ? (
        <section className={styles.block}>
          <h4>Milestones</h4>
          <ul className={styles.rows}>{d.milestones.map(m => <li key={m.id}><span className={styles.row}><span className={styles.diamond} aria-hidden="true" /><span className={styles.rowTitle}>{m.name}</span><span className={styles.rowId}>{dayLabel(m.targetDate) ?? ''}</span></span></li>)}</ul>
        </section>
      ) : null}

      {ordered.map(([k, list]) => (
        <section key={k} className={styles.block}>
          <h4 className={styles.groupHead}><StateIcon state={list[0]!.state} />{k.split('|')[1]}<span className={styles.count}>{list.length}</span></h4>
          <ul className={styles.rows}>{list.map(i => <IssueRow key={i.identifier} i={i} />)}</ul>
        </section>
      ))}
      {d.truncated?.issues && href ? <p className={styles.muted}>More issues on <a href={href} target="_blank" rel="noreferrer">Linear</a>.</p> : null}
    </article>
  );
}

// Linear's own issue page (or project page), with what the item already knows until DAR-517's route answers
export function LinearView({ item, group }: { item: InboxItem; group: SourceGroup }) {
  const key = `/desk/items/${encodeURIComponent(item.id)}/sources/${encodeURIComponent(group.source.id)}/linear`;
  const { data, error, isLoading } = useSWR<LinearDetail>(key, fetcher, { revalidateOnFocus: false, shouldRetryOnError: false });
  if (data?.kind === 'issue') return <IssueView d={data} />;
  if (data?.kind === 'project') return <ProjectView d={data} />;
  return (
    <div className={styles.fallback}>
      <LinearCard group={group} />
      <p className={styles.muted}>{isLoading ? 'Loading from Linear…' : error ? 'The full Linear view is not available yet.' : null}</p>
    </div>
  );
}
