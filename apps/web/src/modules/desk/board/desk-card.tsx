import { Robot } from '@phosphor-icons/react';
import { memo } from 'react';
import { ago, isoSeconds, slackSeconds, stamp } from '../../../lib/format/time';
import { SourceIcon } from '../../../ui/glyphs/glyphs';
import { LaneCard } from '../../../ui/kanban/lane';
import { HoverTip } from '../../../ui/tooltip/tip';
import { headline, whyLine, type Row } from '../model/desk-model';
import { SOURCE_TONE, toneOf } from '../sources/source-groups';
import styles from './board.module.css';

type Props = { row: Row; selected: boolean; onSelect: (id: string) => void; names: Record<string, string> };

// who is asking: the latest author who is not Raj, else the first source
function asker(row: Extract<Row, { kind: 'item' }>) {
  const i = row.item;
  if (i.waitingOn) return i.waitingOn.who;
  const m = i.messages.toSorted((a, b) => Number(b.ts) - Number(a.ts)).find(x => x.userName && !x.via && x.userName !== 'Raj');
  return m?.author?.name ?? m?.userName ?? '';
}

export const DeskCard = memo(function DeskCard({ row, selected, onSelect, names }: Props) {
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
    <li className={styles.slot}>
      <LaneCard id={`row-${row.id}`} layoutId={`desk-${row.id}`} selected={selected} tone={ask ? SOURCE_TONE.agent : toneOf(source)} onPress={() => onSelect(row.id)}>
        <span className={styles.title}>{title}</span>
        {why ? <span className={styles.why}>{why}</span> : null}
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
