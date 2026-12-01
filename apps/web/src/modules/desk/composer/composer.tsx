import { AnimatePresence, motion } from 'motion/react';
import { rise } from '../../../lib/motion/spec';
import type { InboxItem, OrchestratorRef } from '../../../lib/api/types';
import { SendForm } from './send-form';
import { ReplyForm } from './reply-form';
import { GroupForm } from './group-form';
import { WaitForm } from './wait-form';
import styles from './composer.module.css';

export type ComposerMode = 'send' | 'reply' | 'group' | 'wait' | null;

type Props = {
  item: InboxItem;
  mode: ComposerMode;
  onMode: (m: ComposerMode) => void;
  allItems: InboxItem[];
  orchestrators: OrchestratorRef[];
  onSelect: (id: string) => void;
  rajNames: Set<string>;
};

const PANEL = rise(8);

export function Composer({ item, mode, onMode, allItems, orchestrators, onSelect, rajNames }: Props) {
  const close = () => onMode(null);
  return (
    <AnimatePresence initial={false}>
      {mode ? (
        <motion.div
          key={mode}
          className={styles.composer}
          initial={PANEL.initial}
          animate={PANEL.animate}
          exit={PANEL.exit}
          transition={PANEL.transition}
        >
          {mode === 'send' ? <SendForm item={item} orchestrators={orchestrators} onClose={close} /> : null}
          {mode === 'reply' ? <ReplyForm item={item} onClose={close} /> : null}
          {mode === 'wait' ? <WaitForm item={item} onClose={close} rajNames={rajNames} /> : null}
          {mode === 'group' ? <GroupForm item={item} allItems={allItems} onClose={close} onSelect={onSelect} /> : null}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
