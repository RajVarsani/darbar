import { ArrowLeft, ArrowUpRight, Prohibit, X } from '@phosphor-icons/react';
import { useState } from 'react';
import { errorText } from '../../../lib/api/client';
import type { BoardEvent, Task, TaskStatus } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { t3Deeplink } from '../../../lib/format/t3-link';
import { ago, isoSeconds } from '../../../lib/format/time';
import { StatusDot, TypeTag } from '../../../ui/glyphs/glyphs';
import { IconButton } from '../../../ui/button/button';
import { Pressable } from '../../../ui/pressable/pressable';
import { Select } from '../../../ui/select/select';
import { HoverTip } from '../../../ui/tooltip/tip';
import { Markdown } from '../../../ui/markdown/markdown';
import { AskBlock } from './ask-block';
import { Link as HeroLink } from '@heroui/react';
import type { BoardModel } from '../hooks/use-board-model';
import { isOpenFeedback } from '../hooks/use-board-model';
import styles from './task-detail.module.css';

const MOVABLE: TaskStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'qa', 'blocked', 'done', 'cancelled'];

type Props = { task: Task; model: BoardModel; events: BoardEvent[]; onClose: () => void; onOpen: (ref: string) => void; onMove: (t: Task, s: TaskStatus) => Promise<void> };

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>{title}{count !== undefined ? <span>{count}</span> : null}</h3>
      {children}
    </section>
  );
}

export function TaskDetail({ task, model, events, onClose, onOpen, onMove }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reviews = model.reviewsOf(task);
  const subtasks = model.subtasksOf(task);
  const feedback = model.feedbackOf(task);
  const parent = task.parentTaskId ? model.byId.get(task.parentTaskId) : undefined;
  const mine = events.filter(e => e.taskId === task._id);
  const t3 = t3Deeplink(task.t3Link);

  async function move(status: TaskStatus) {
    setBusy(true);
    setError(null);
    try { await onMove(task, status); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }

  return (
    <div className={styles.panel}>
      <header className={styles.top} data-task-detail>
        <span className={styles.back}><IconButton label="Back to tasks" size={30} onPress={onClose}><ArrowLeft /></IconButton></span>
        <span className={styles.id}>{task.shortId}</span>
        <TypeTag type={task.type} />
        {t3 ? <HeroLink className={styles.link} href={t3}>T3 thread<ArrowUpRight aria-hidden="true" /></HeroLink> : <span />}
        <span className={styles.close}><IconButton label="Close (Esc)" size={30} onPress={onClose}><X /></IconButton></span>
      </header>
      <div className={styles.scroll}>
        <h2 className={styles.title}>{task.title}</h2>
        {task.now ? <div className={styles.now}><Markdown breaks text={task.now.text} /><time>{ago(isoSeconds(task.now.at))} ago</time></div> : null}
        {task.ask && !task.ask.answeredAt ? <AskBlock task={task} /> : null}
        {parent ? <Pressable className={styles.parent} onPress={() => onOpen(parent.shortId)}>Subtask of {parent.shortId} {parent.title}</Pressable> : null}
        <dl className={styles.props}>
          <div><dt>Status</dt><dd>
            <StatusDot status={task.status} />
            <Select<TaskStatus> label="Status" scale="sm" className={styles.status} value={task.status} isDisabled={busy} onChange={s => { if (s !== task.status) void move(s); }}
              options={MOVABLE.map(s => ({ value: s, label: STATUS_LABEL[s] }))} />
          </dd></div>
          <div><dt>Assignee</dt><dd>{task.assignee ?? <span className={styles.muted}>Unassigned</span>}</dd></div>
          <div><dt>Review lanes</dt><dd>{(task.lanes ?? []).join(', ') || <span className={styles.muted}>None</span>}</dd></div>
          <div><dt>Updated</dt><dd><HoverTip content={task.updatedAt}>{ago(isoSeconds(task.updatedAt))} ago</HoverTip></dd></div>
        </dl>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        {task.blocker ? <p className={styles.blocker}><Prohibit aria-hidden="true" /><Markdown breaks text={task.blocker} /></p> : null}
        {task.description ? <Section title="Description"><Markdown breaks className={styles.prose} text={task.description} /></Section> : null}
        {task.notes ? <Section title="Notes"><Markdown breaks className={styles.prose} text={task.notes} /></Section> : null}
        {reviews.length ? (
          <Section title="Reviews" count={reviews.length}>
            <ul className={styles.rows}>
              {reviews.map(r => (
                <li key={r._id}><Pressable onPress={() => onOpen(r.shortId)}>
                  <StatusDot status={r.status} /><span className={styles.ellipsis}>{r.lane ?? 'review'}</span><span className={styles.muted}>{r.assignee}</span><span className={styles.muted}>{STATUS_LABEL[r.status]}</span>
                </Pressable></li>
              ))}
            </ul>
          </Section>
        ) : null}
        {subtasks.length ? (
          <Section title="Subtasks" count={subtasks.length}>
            <ul className={styles.rows}>
              {subtasks.map(s => (
                <li key={s._id}><Pressable onPress={() => onOpen(s.shortId)}>
                  <StatusDot status={s.status} /><span className={styles.ellipsis}>{s.shortId} {s.title}</span><span /><span className={styles.muted}>{STATUS_LABEL[s.status]}</span>
                </Pressable></li>
              ))}
            </ul>
          </Section>
        ) : null}
        {feedback.length ? (
          <Section title="Feedback" count={feedback.length}>
            <ul className={styles.feedback}>
              {feedback.map(f => (
                <li key={f._id} data-open={isOpenFeedback(f) || undefined}>
                  <p className={styles.fbHead}><b>{f.shortId}</b><span>{f.author}</span><span>{f.status.replace('_', ' ')}</span></p>
                  <p className={styles.fbBody}>{f.body}</p>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        {task.commits?.length ? (
          <Section title="Commits" count={task.commits.length}>
            <p className={styles.commits}>{task.commits.map(c => <code key={c}>{c.slice(0, 10)}</code>)}</p>
          </Section>
        ) : null}
        {mine.length ? (
          <Section title="Activity">
            <ol className={styles.events}>{mine.map(e => <li key={e._id}><time>{ago(isoSeconds(e.at))}</time><Markdown breaks text={e.text} /></li>)}</ol>
          </Section>
        ) : null}
      </div>
    </div>
  );
}
