import { Toast } from '@heroui/react';
import { motion } from 'motion/react';
import { rise } from '../../../lib/motion/spec';
import styles from './toast-host.module.css';

const PILL = rise(16);

// HeroUI toast queue and region; Motion enters the black pill
export function ToastHost() {
  return (
    <Toast.Provider placement="bottom" maxVisibleToasts={1} width={280}>
      {({ toast }) => {
        const c = toast.content;
        return (
          <Toast toast={toast} placement="bottom">
            <motion.div className={styles.pill} initial={PILL.initial} animate={PILL.animate} transition={PILL.transition}>
              <Toast.Content><Toast.Title>{c?.title}</Toast.Title></Toast.Content>
              {c?.actionProps?.children ? <Toast.ActionButton {...c.actionProps} /> : null}
            </motion.div>
          </Toast>
        );
      }}
    </Toast.Provider>
  );
}
