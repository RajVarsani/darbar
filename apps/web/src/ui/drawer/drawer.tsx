import { Modal } from '@heroui/react';
import { X } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { slide } from '../../lib/motion/spec';
import { IconButton } from '../button/button';
import styles from './drawer.module.css';

const DRAWER = slide(32);

// a right-hand sheet over the page (Log, Archive): HeroUI modal root, Motion slide, Esc or the scrim closes it
export function Drawer({ title, isOpen, onClose, children, aside }: { title: string; isOpen: boolean; onClose: () => void; children: ReactNode; aside?: ReactNode }) {
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={o => { if (!o) onClose(); }} isDismissable>
      <Modal.Container placement="center" className={styles.container}>
        <Modal.Dialog aria-label={title}>
          <motion.div className={styles.drawer} initial={DRAWER.initial} animate={DRAWER.animate} transition={DRAWER.transition}>
            <div className={styles.head}>
              <h2 className={styles.title}>{title}{aside}</h2>
              <IconButton label="Close" size={30} onPress={onClose}><X /></IconButton>
            </div>
            <div className={styles.body}>{children}</div>
          </motion.div>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

export const drawerStyles = styles;
