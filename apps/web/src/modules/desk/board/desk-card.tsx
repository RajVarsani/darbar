import { Robot } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { memo, useState, type DragEvent } from 'react';
import { fade } from '../../../lib/motion/spec';
import { ago, isoSeconds, slackSeconds, stamp } from '../../../lib/format/time';
import { SourceIcon } from '../../../ui/glyphs/glyphs';
import { LaneCard } from '../../../ui/kanban/lane';
import { HoverTip } from '../../../ui/tooltip/tip';
import { LivingText } from '../../../ui/living-text/living-text';
import { useRewriting } from '../../../lib/queries/use-desk-events';
import { headline, whyLine, type Row } from '../model/desk-model';
import { SOURCE_TONE, toneOf } from '../sources/source-groups';
import { endSourceDrag, sourceDrag, type SourceAction } from '../sources/source-drag';
import styles from './board.module.css';

type Props = { row: Row; selected: boolean; onSelect: (id: string) => void; names: Record<string, string>; onMerge?: (fromId: string, toId: string) => void; onSource?: SourceAction };

// the dragged item rides in the drag type itself, so a target can tell during dragover whether it is being dragged onto itself
const DRAG = 'application/x-desk-item-';
const draggedId = (e: DragEvent) => e.dataTransfer.types.find(t => t.startsWith(DRAG))?.slice(DRAG.length) ?? null;

// who is asking: the latest author who is not Raj, else the first source
function asker(row: Extract<Row, { kind: 'item' }>) {
  const i = row.item;
  if (i.waitingOn) return i.waitingOn.who;
  const m = i.messages.toSorted((a, b) => Number(b.ts) - Number(a.ts)).find(x => x.userName && !x.via && x.userName !== 'Raj');
  return m?.author?.name ?? m?.userName ?? '';
}

export const DeskCard = memo(function DeskCard({ row, selected, onSelect, names, onMerge, onSource }: Props) {
  const [over, setOver] = useState<string | null>(null);
  const rewriting = useRewriting(row.kind === 'item' ? row.id : null);
  const [dragging, setDragging] = useState(false);
  const ask = row.kind === 'ask' ? row.ask : null;
  const item = row.kind === 'item' ? row.item : null;
  const source = item?.sources.find(s => s.label !== 'Gabbar intake') ?? item?.sources[0];
  const title = ask ? ask.text : headline(item!, names);
  const why = ask ? '' : whyLine(item!, names);
  const who = ask ? ask.orchestratorName : asker(row as Extract<Row, { kind: 'item' }>);
  // the glyph already says # for a channel, so the label drops its own
  const where = ask ? '' : (source?.label ?? '').replace(/^#/, '');
  const ref = ask ? ask.taskRef : item!.taskRef;
  const seconds = ask ? isoSeconds(ask.askedAt) : slackSeconds(item!.lastActivityTs);
  return (
    <li
      className={styles.slot}
      data-dragging={dragging || undefined}
      data-merge-target={over ? '' : undefined}
      draggable={!ask && !!onMerge}
      onDragStart={e => { if (ask) return; e.dataTransfer.setData(DRAG + row.id, row.id); e.dataTransfer.effectAllowed = 'move'; setDragging(true); }}
      onDragEnd={() => setDragging(false)}
      onDragOver={e => {
        if (ask) return;
        // a source tab: Move, or Copy with Option/Alt held
        const src = sourceDrag();
        if (src && onSource) {
          if (src.itemId === row.id) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = e.altKey ? 'copy' : 'move';
          const label = `${e.altKey ? 'Copy' : 'Move'} ${src.label} to ${title}`;
          if (over !== label) setOver(label);
          return;
        }
        const from = draggedId(e); if (!onMerge || !from || from === row.id) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; const label = `Merge into ${title}`; if (over !== label) setOver(label);
      }}
      onDragLeave={e => { if (!(e.currentTarget as Node).contains(e.relatedTarget as Node | null)) setOver(null); }}
      onDrop={e => {
        setOver(null);
        if (ask) return;
        const src = sourceDrag();
        if (src && onSource) { if (src.itemId === row.id) return; e.preventDefault(); endSourceDrag(); onSource(e.altKey ? 'copy' : 'move', src, row.id); return; }
        const from = draggedId(e); if (!onMerge || !from || from === row.id) return; e.preventDefault(); onMerge(from, row.id);
      }}
    >
      <AnimatePresence>
        {over ? (
          <motion.span className={styles.dropLabel} initial={fade.initial} animate={fade.animate} exit={fade.exit} transition={fade.transition} aria-hidden="true">
            {over}
          </motion.span>
        ) : null}
      </AnimatePresence>
      <LaneCard id={`row-${row.id}`} layoutId={`desk-${row.id}`} selected={selected} tone={ask ? SOURCE_TONE.agent : toneOf(source)} onPress={() => onSelect(row.id)}>
        <LivingText className={styles.title} text={title} busy={rewriting} />
        {why ? <LivingText className={styles.why} text={why} busy={rewriting} /> : null}
        <span className={styles.meta}>
          <span className={styles.line}>
            <span className={styles.icon}>{ask ? <Robot weight="fill" aria-label={`${ask.orchestrator} asks`} /> : <SourceIcon source={source} />}</span>
            {who ? <span className={styles.who}>{who}</span> : null}
            {where && where !== who ? <span className={styles.where}>{where}</span> : null}
            {ref ? <span className={styles.ref}>{ref}</span> : null}
          </span>
          <HoverTip className={styles.age} content={stamp(seconds)}><time>{ago(seconds)}</time></HoverTip>
        </span>
      </LaneCard>
    </li>
  );
});
