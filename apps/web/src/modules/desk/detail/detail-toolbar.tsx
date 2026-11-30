import { ArrowBendUpLeft, ArrowLeft, Check, ArrowCounterClockwise, PaperPlaneTilt, GitMerge } from '@phosphor-icons/react';
import type { InboxItem } from '../../../lib/api/types';
import { SECTION_LABEL } from '../../../lib/format/labels';
import { Button, IconButton } from '../../../ui/button/button';
import type { ComposerMode } from '../composer/composer';
import styles from './detail.module.css';

type Props = {
  item: InboxItem;
  mode: ComposerMode;
  busy: boolean;
  onMode: (m: ComposerMode) => void;
  onDone: () => void;
  onBack: () => void;
  canGroup: boolean;
};

export function DetailToolbar({ item, mode, busy, onMode, onDone, onBack, canGroup }: Props) {
  const done = item.state === 'done';
  const hasSlack = item.sources.some(s => s.kind === 'slack');
  return (
    <div className={styles.toolbar}>
      <IconButton className={styles.back} size={40} label="Back to list" onClick={onBack}><ArrowLeft /></IconButton>
      <span className={styles.section} data-state={item.state}><i aria-hidden="true" />{SECTION_LABEL[item.state]}</span>
      <div className={styles.actions}>
        {canGroup ? (
          <Button tone="ghost" icon={<GitMerge />} hint="M" aria-pressed={mode === 'group'} onClick={() => onMode(mode === 'group' ? null : 'group')}>Merge</Button>
        ) : null}
        {hasSlack ? (
          <Button icon={<ArrowBendUpLeft />} hint="R" aria-pressed={mode === 'reply'} onClick={() => onMode(mode === 'reply' ? null : 'reply')}>Reply</Button>
        ) : null}
        {!item.taskRef && !done ? (
          <Button icon={<PaperPlaneTilt />} hint="S" aria-pressed={mode === 'send'} onClick={() => onMode(mode === 'send' ? null : 'send')}>Send</Button>
        ) : null}
        <Button tone={done ? 'default' : 'primary'} icon={done ? <ArrowCounterClockwise /> : <Check />} hint="E" onClick={onDone} disabled={busy}>
          {done ? 'Reopen' : 'Done'}
        </Button>
      </div>
    </div>
  );
}
