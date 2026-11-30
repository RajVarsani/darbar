import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { InboxItem, OrchestratorRef } from '../../../lib/api/types';
import { EmptyState } from '../../../ui/empty-state/empty-state';
import { Composer, type ComposerMode } from '../composer/composer';
import { DetailHeader } from './detail-header';
import { DetailToolbar } from './detail-toolbar';
import { MessageLog } from './message-log';
import styles from './detail.module.css';

type Props = {
  item: InboxItem | undefined;
  allItems: InboxItem[];
  names: Record<string, string>;
  orchestrators: OrchestratorRef[];
  mode: ComposerMode;
  busy: boolean;
  onMode: (m: ComposerMode) => void;
  onDone: () => void;
  onBack: () => void;
  onSelect: (id: string) => void;
  mobileOpen: boolean;
};

export function ItemDetail(p: Props) {
  const reduce = useReducedMotion();
  if (!p.item) {
    return <section className={styles.detail} aria-label="Item"><EmptyState title="No item selected">Use j and k to move through the list.</EmptyState></section>;
  }
  const item = p.item;
  const canGroup = p.allItems.length > 1;
  return (
    <section className={styles.detail} aria-label="Item" data-open data-mobile-open={p.mobileOpen || undefined}>
      <DetailToolbar item={item} mode={p.mode} busy={p.busy} onMode={p.onMode} onDone={p.onDone} onBack={p.onBack} canGroup={canGroup} />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={item.id}
          className={styles.body}
          initial={reduce ? false : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? undefined : { opacity: 0 }}
          transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
        >
          <DetailHeader item={item} orchestrators={p.orchestrators} names={p.names} />
          <MessageLog item={item} names={p.names} />
        </motion.div>
      </AnimatePresence>
      <Composer key={item.id} item={item} mode={p.mode} onMode={p.onMode} allItems={p.allItems} orchestrators={p.orchestrators} onSelect={p.onSelect} />
    </section>
  );
}
