import { memo } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { InboxItem } from '../../../lib/api/types';
import { slackText } from '../../../lib/format/slack-text';
import { ago, slackSeconds, stamp } from '../../../lib/format/time';
import { SourceGlyph } from '../../../ui/glyphs/glyphs';
import styles from './list.module.css';

type Props = { item: InboxItem; selected: boolean; onSelect: (id: string) => void; names: Record<string, string> };

export const ItemRow = memo(function ItemRow({ item, selected, onSelect, names }: Props) {
  const reduce = useReducedMotion();
  const secondary = item.summary !== item.title ? item.summary : item.why;
  const source = item.sources[0];
  return (
    <motion.li
      layout={reduce ? false : 'position'}
      initial={false}
      exit={reduce ? undefined : { opacity: 0, x: -12, transition: { duration: 0.18 } }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className={styles.rowWrap}
    >
      <button type="button" id={`item-${item.id}`} className={styles.row} data-selected={selected || undefined} aria-current={selected || undefined} onClick={() => onSelect(item.id)}>
        <span className={styles.rowIcon}><SourceGlyph source={source} size={38} /></span>
        <span className={styles.rowTitle}>{slackText(item.title, names)}</span>
        <time className={styles.rowAge} title={stamp(slackSeconds(item.lastActivityTs))}>{ago(slackSeconds(item.lastActivityTs))}</time>
        <span className={styles.rowMeta}>
          <span className={styles.rowWhere}>{source?.label}{item.sources.length > 1 ? ` +${item.sources.length - 1}` : ''}</span>
          <span className={styles.rowSub}>{slackText(secondary ?? '', names)}</span>
        </span>
        <span className={styles.rowRef}>{item.taskRef ?? item.project ?? ''}</span>
      </button>
    </motion.li>
  );
});
