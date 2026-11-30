import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { InboxItem, OrchestratorRef } from '../../../lib/api/types';
import { SendForm } from './send-form';
import { ReplyForm } from './reply-form';
import { GroupForm } from './group-form';
import styles from './composer.module.css';

export type ComposerMode = 'send' | 'reply' | 'group' | null;

type Props = {
  item: InboxItem;
  mode: ComposerMode;
  onMode: (m: ComposerMode) => void;
  allItems: InboxItem[];
  orchestrators: OrchestratorRef[];
  onSelect: (id: string) => void;
};

export function Composer({ item, mode, onMode, allItems, orchestrators, onSelect }: Props) {
  const reduce = useReducedMotion();
  const close = () => onMode(null);
  return (
    <AnimatePresence initial={false}>
      {mode ? (
        <motion.div
          key={mode}
          className={styles.composer}
          initial={reduce ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? undefined : { opacity: 0, y: 8, transition: { duration: 0.1 } }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        >
          {mode === 'send' ? <SendForm item={item} orchestrators={orchestrators} onClose={close} /> : null}
          {mode === 'reply' ? <ReplyForm item={item} onClose={close} /> : null}
          {mode === 'group' ? <GroupForm item={item} allItems={allItems} onClose={close} onSelect={onSelect} /> : null}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
