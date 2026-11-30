import { AnimatePresence } from 'motion/react';
import type { InboxItem, ItemState } from '../../../lib/api/types';
import { SECTION_LABEL } from '../../../lib/format/labels';
import { EmptyState } from '../../../ui/empty-state/empty-state';
import { ItemRow } from './item-row';
import styles from './list.module.css';

type Props = { names: Record<string, string>; items: InboxItem[]; selectedId: string | null; onSelect: (id: string) => void; section: ItemState; searching: boolean };

const EMPTY: Record<ItemState, string> = {
  needs_you: 'Nothing needs you right now.',
  needs_routing: 'Every item has an orchestrator.',
  with_orchestrator: 'No item is with an orchestrator.',
  waiting: 'Nobody owes you a reply.',
  done: 'No settled items yet.',
};

export function ItemList({ names, items, selectedId, onSelect, section, searching }: Props) {
  if (!items.length) {
    return <EmptyState title={searching ? 'No matches' : SECTION_LABEL[section]}>{searching ? 'Try a different search or source filter.' : EMPTY[section]}</EmptyState>;
  }
  return (
    <ul className={styles.list} aria-label={SECTION_LABEL[section]}>
      <AnimatePresence initial={false}>
        {items.map(i => <ItemRow key={i.id} names={names} item={i} selected={i.id === selectedId} onSelect={onSelect} />)}
      </AnimatePresence>
    </ul>
  );
}
