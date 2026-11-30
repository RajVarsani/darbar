import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Kbd } from '../../../ui/kbd/kbd';
import styles from './undo-toast.module.css';

type Props = { message: string | null; canUndo: boolean; onUndo: () => void };

export function UndoToast({ message, canUndo, onUndo }: Props) {
  const reduce = useReducedMotion();
  return (
    <div className={styles.anchor} aria-live="polite">
      <AnimatePresence>
        {message ? (
          <motion.div
            className={styles.toast}
            initial={reduce ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: 12 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <span>{message}</span>
            {canUndo ? <button type="button" onClick={onUndo}>Undo <Kbd>Z</Kbd></button> : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
