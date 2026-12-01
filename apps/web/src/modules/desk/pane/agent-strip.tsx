import { Link as HeroLink } from '@heroui/react';
import type { Task } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { ago, isoSeconds } from '../../../lib/format/time';
import { StatusDot } from '../../../ui/glyphs/glyphs';
import styles from './pane.module.css';

// the linked task in one line: ref, status, what the agent says it is doing now
export function AgentStrip({ task, taskRef, prefix }: { task: Task | undefined; taskRef: string; prefix: string | null }) {
  return (
    <p className={styles.strip}>
      {task ? <StatusDot status={task.status} /> : null}
      <HeroLink className={styles.stripRef} href={`/o/${encodeURIComponent(prefix ?? taskRef.split('-')[0] ?? '')}?task=${encodeURIComponent(taskRef)}`}>{taskRef}</HeroLink>
      {task ? <span className={styles.stripStatus}>{STATUS_LABEL[task.status]}</span> : null}
      {task?.now ? <span className={styles.stripNow}>{task.now.text}</span> : task?.blocker ? <span className={styles.stripNow}>{task.blocker}</span> : null}
      {task?.now ? <time className={styles.stripAge}>{ago(isoSeconds(task.now.at))}</time> : null}
    </p>
  );
}
