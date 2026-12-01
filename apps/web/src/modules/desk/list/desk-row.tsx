import { Robot } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { memo } from 'react';
import { ago, isoSeconds, slackSeconds, stamp } from '../../../lib/format/time';
import { row as ROW } from '../../../lib/motion/spec';
import { SourceGlyph } from '../../../ui/glyphs/glyphs';
import { Glide } from '../../../ui/motion/glide';
import { Pressable } from '../../../ui/pressable/pressable';
import { HoverTip } from '../../../ui/tooltip/tip';
import { askLine, type Row } from '../model/desk-model';
import styles from './list.module.css';

type Props = { row: Row; selected: boolean; onSelect: (id: string) => void; names: Record<string, string> };

// who is asking: the latest author who is not Raj, else the first source
function asker(row: Extract<Row, { kind: 'item' }>) {
  const i = row.item;
  if (i.waitingOn) return `Waiting on ${i.waitingOn.who}`;
  const m = i.messages.toSorted((a, b) => Number(b.ts) - Number(a.ts)).find(x => x.userName && !x.via && x.userName !== 'Raj');
  return m?.userName ?? i.sources[0]?.label ?? '';
}

export const DeskRow = memo(function DeskRow({ row, selected, onSelect, names }: Props) {
  const ask = row.kind === 'ask' ? row.ask : null;
  const item = row.kind === 'item' ? row.item : null;
  const title = ask ? ask.text : askLine(item!, names);
  const who = ask ? ask.orchestratorName : asker(row as Extract<Row, { kind: 'item' }>);
  const where = ask ? ask.taskRef : item!.sources[0]?.label ?? '';
  const ref = ask ? null : item!.taskRef;
  const seconds = ask ? isoSeconds(ask.askedAt) : slackSeconds(item!.lastActivityTs);
  return (
    <motion.li layout="position" initial={ROW.initial} animate={ROW.animate} exit={ROW.exit} transition={ROW.transition} className={styles.rowWrap}>
      <Pressable id={`row-${row.id}`} className={styles.row} data-selected={selected || undefined} data-ask={ask ? '' : undefined} aria-current={selected || undefined} onPress={() => onSelect(row.id)}>
        {selected ? <Glide id="desk-selection" tone="row" /> : null}
        <span className={styles.glyph}>{ask ? <span className={styles.askMark} role="img" aria-label={`${ask.orchestrator} asks`}><Robot weight="fill" aria-hidden="true" /></span> : <SourceGlyph source={item!.sources[0]} size={28} />}</span>
        <span className={styles.title}>{title}</span>
        <HoverTip className={styles.age} content={stamp(seconds)}><time>{ago(seconds)}</time></HoverTip>
        <span className={styles.meta}>
          <span className={styles.who}>{who}</span>
          {where && where !== who ? <span className={styles.where}>{where}</span> : null}
          {ref ? <span className={styles.ref}>{ref}</span> : null}
        </span>
      </Pressable>
    </motion.li>
  );
});
