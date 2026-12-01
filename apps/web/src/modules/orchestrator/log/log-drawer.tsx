import { Modal } from '@heroui/react';
import { motion } from 'motion/react';
import type { BoardEvent } from '../../../lib/api/types';
import { slide } from '../../../lib/motion/spec';
import styles from './log-drawer.module.css';

const DRAWER = slide(32);
const SHOWN = 120;

// the activity log, one press away instead of on the page
export function LogDrawer({ events, isOpen, onClose }: { events: BoardEvent[]; isOpen: boolean; onClose: () => void }) {
  const rows = events.toSorted((a, b) => b.at.localeCompare(a.at)).slice(0, SHOWN);
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={o => { if (!o) onClose(); }} isDismissable>
      <Modal.Container placement="center" className={styles.container}>
        <Modal.Dialog aria-label="Log">
          <motion.div className={styles.drawer} initial={DRAWER.initial} animate={DRAWER.animate} transition={DRAWER.transition}>
            <h2 className={styles.title}>Log</h2>
            <ol className={styles.list}>
              {rows.map(e => (
                <li key={e._id}>
                  <time dateTime={e.at}>{new Date(e.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time>
                  <span>{e.text}</span>
                </li>
              ))}
              {!rows.length ? <li className={styles.none}>Nothing logged yet.</li> : null}
            </ol>
          </motion.div>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
