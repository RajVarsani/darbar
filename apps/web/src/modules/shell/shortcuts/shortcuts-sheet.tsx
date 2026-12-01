import { Modal } from '@heroui/react';
import { motion } from 'motion/react';
import { rise } from '../../../lib/motion/spec';
import { Kbd } from '../../../ui/kbd/kbd';
import styles from './shortcuts-sheet.module.css';

const GROUPS: { title: string; keys: [string, string][] }[] = [
  { title: 'Anywhere', keys: [['⌘ K', 'Search and go'], ['g d', 'Court'], ['g o', 'Orchestrator'], ['g m', 'Memory'], ['g a', 'Archive (on a board)'], ['?', 'This sheet']] },
  { title: 'Court', keys: [['j / k', 'Next / previous card'], ['h / l', 'Previous / next column'], ['1 to 3', 'Jump to a column'], ['enter', 'Open'], ['r', 'Reply draft or answer'], ['s', 'Send to orchestrator'], ['w', 'Waiting on'], ['e', 'Done or reopen'], ['z', 'Undo done'], ['o', 'Open source'], ['t', 'Open T3'], ['/', 'Search'], ['esc', 'Back']] },
  { title: 'Orchestrator', keys: [['j / k', 'Next / previous task'], ['h / l', 'Previous / next column'], ['enter', 'Open task in the pane'], ['g l', 'Log'], ['t', 'Open T3'], [',', 'Settings'], ['esc', 'Close the pane']] },
];

const SHEET = rise(14);

export function ShortcutsSheet({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={open => { if (!open) onClose(); }} isDismissable>
      <Modal.Container placement="center" className={styles.container}>
        <Modal.Dialog aria-label="Keyboard shortcuts">
          <motion.div className={styles.sheet} {...SHEET}>
          <Modal.Header className={styles.header}><Modal.Heading className={styles.title}>Keyboard shortcuts</Modal.Heading></Modal.Header>
          <Modal.Body className={styles.groups}>
            {GROUPS.map(g => (
              <section key={g.title}>
                <h3 className={styles.group}>{g.title}</h3>
                <dl className={styles.list}>
                  {g.keys.map(([k, v]) => (
                    <div key={k} className={styles.row}><dt>{k.split(' ').map(p => p === '/' || p === 'to' ? <span key={p}> {p} </span> : <Kbd key={p}>{p}</Kbd>)}</dt><dd>{v}</dd></div>
                  ))}
                </dl>
              </section>
            ))}
          </Modal.Body>
          </motion.div>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
