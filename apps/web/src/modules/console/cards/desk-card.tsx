import { useLocation } from 'wouter';
import type { InboxItem, ItemState } from '../../../lib/api/types';
import { SECTION_LABEL } from '../../../lib/format/labels';
import { HatchedBar } from '../../../ui/bars/hatched-bar';
import { Card } from '../../../ui/card/card';
import { setSection } from '../../desk/hooks/section-store';
import styles from './cards.module.css';

const ROWS: { s: ItemState; tone: 'pink' | 'blue' | 'green' }[] = [
  { s: 'needs_routing', tone: 'pink' },
  { s: 'with_orchestrator', tone: 'blue' },
  { s: 'waiting', tone: 'green' },
];

export function DeskCard({ items }: { items: InboxItem[] }) {
  const [, navigate] = useLocation();
  const n = (s: ItemState) => items.filter(i => i.state === s).length;
  const open = items.filter(i => i.state !== 'done').length;
  const go = (s: ItemState) => { setSection(s); navigate('/desk'); };
  return (
    <Card title="Desk">
      <button type="button" className={styles.hero} onClick={() => go('needs_you')}>
        <span className={styles.heroValue}>{n('needs_you')}</span>
        <span className={styles.heroLabel}>{SECTION_LABEL.needs_you}</span>
      </button>
      <div className={styles.rule} />
      <div className={styles.bars}>
        {ROWS.map(r => <HatchedBar key={r.s} label={SECTION_LABEL[r.s]} value={n(r.s)} max={Math.max(1, open)} tone={r.tone} onClick={() => go(r.s)} />)}
      </div>
    </Card>
  );
}
