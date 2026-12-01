import { Modal } from '@heroui/react';
import { motion } from 'motion/react';
import type { BoardPayload } from '../../lib/api/types';
import { rise } from '../../lib/motion/spec';
import styles from './orchestrator-page.module.css';

const SHEET = rise(12);

// configuration lives here, behind `,`, never on the main view
export function SettingsSheet({ board, isOpen, onClose }: { board: BoardPayload | undefined; isOpen: boolean; onClose: () => void }) {
  const p = board?.project;
  const rows: [string, string][] = p ? [
    ['Prefix', p.prefix],
    ['Repos', p.repos.join(', ') || 'None'],
    ['Review lanes', (p.pipeline?.reviews ?? []).map(l => `${l.label ?? l.lane} (${l.manager})`).join(', ') || 'None'],
    ['Auto-advance after review', p.pipeline?.autoAdvance === false ? 'Off' : 'On'],
    ['Crew', (p.crew ?? []).map(c => c.name).join(', ') || 'None'],
    ['Linear', p.linearUrl ?? 'Not linked'],
    ['Share link', `/p/${p.capId}`],
  ] : [];
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={o => { if (!o) onClose(); }} isDismissable>
      <Modal.Container placement="center">
        <Modal.Dialog aria-label="Orchestrator settings">
          <motion.div className={styles.sheet} initial={SHEET.initial} animate={SHEET.animate} transition={SHEET.transition}>
            <h2 className={styles.sheetTitle}>{p?.name ?? 'Orchestrator'} settings</h2>
            <dl className={styles.config}>
              {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
            <p className={styles.sheetHint}>Change these through the darbar MCP tools (set_repos, set_pipeline, set_crew).</p>
          </motion.div>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
