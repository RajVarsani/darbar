import { ChatCircle, CircleHalfTilt, GithubLogo, Hash, SlackLogo } from '@phosphor-icons/react';
import type { ItemSource, TaskStatus, TaskType } from '../../lib/api/types';
import { STATUS_LABEL } from '../../lib/format/labels';
import { HoverTip } from '../tooltip/tip';
import styles from './glyphs.module.css';

// status as a small dot; colour only carries meaning
export function StatusDot({ status, size = 8 }: { status: TaskStatus; size?: number }) {
  return <i className={styles.dot} style={{ width: size, height: size, background: `var(--status-${status})` }} role="img" aria-label={STATUS_LABEL[status]} />;
}

export function StatusPill({ status }: { status: TaskStatus }) {
  return <span className={styles.pill}><StatusDot status={status} size={7} />{STATUS_LABEL[status]}</span>;
}

const TYPE_LABEL: Record<TaskType, string> = { feature: 'Feature', bug: 'Bug', chore: 'Chore', review: 'Review', regression: 'Regression' };

export function TypeTag({ type }: { type: TaskType }) {
  return <span className={styles.type} data-type={type}>{TYPE_LABEL[type] ?? type}</span>;
}

function sourceMark(source: ItemSource | undefined) {
  const kind = source?.kind ?? 'slack';
  const thread = !!source?.threadTs || !!source?.label.startsWith('#');
  const Icon = kind === 'linear' ? CircleHalfTilt : kind === 'github' ? GithubLogo : thread ? Hash : ChatCircle;
  const label = kind === 'linear' ? 'Linear' : kind === 'github' ? 'GitHub' : thread ? 'Slack thread' : 'Slack direct message';
  return { Icon, label };
}

// bare source mark, coloured by the caller
export function SourceIcon({ source, size = 13 }: { source: ItemSource | undefined; size?: number }) {
  const { Icon, label } = sourceMark(source);
  return <Icon size={size} weight="bold" role="img" aria-label={label} />;
}

// monochrome source mark inside a hairline circle
export function SourceGlyph({ source, size = 36 }: { source: ItemSource | undefined; size?: number }) {
  const { Icon, label } = sourceMark(source);
  return (
    <HoverTip content={label} className={styles.sourceTip}>
      <span className={styles.source} style={{ width: size, height: size }} role="img" aria-label={label}>
        <Icon size={Math.round(size * 0.44)} aria-hidden="true" />
      </span>
    </HoverTip>
  );
}

export const SlackMark = ({ size = 14 }: { size?: number }) => <SlackLogo size={size} aria-hidden="true" />;
