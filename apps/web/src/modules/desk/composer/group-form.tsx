import { useId, useMemo, useState } from 'react';
import type { InboxItem } from '../../../lib/api/types';
import { SECTION_LABEL } from '../../../lib/format/labels';
import { Button } from '../../../ui/button/button';
import { Select } from '../../../ui/select/select';
import { useItemActions } from '../hooks/use-item-actions';
import { useSubmit } from './use-submit';
import styles from './composer.module.css';

type Props = { item: InboxItem; allItems: InboxItem[]; onClose: () => void; onSelect: (id: string) => void };

export function GroupForm({ item, allItems, onClose, onSelect }: Props) {
  const id = useId();
  const actions = useItemActions();
  const { busy, note, run } = useSubmit();
  const [target, setTarget] = useState('');
  const [source, setSource] = useState('');
  const [confirm, setConfirm] = useState<'merge' | 'split' | null>(null);
  // open items first, newest first; done items stay reachable
  const targets = useMemo(() => allItems
    .filter(i => i.id !== item.id)
    .toSorted((a, b) => Number(a.state === 'done') - Number(b.state === 'done') || Number(b.lastActivityTs) - Number(a.lastActivityTs)), [allItems, item.id]);

  return (
    <div className={styles.forms}>
      <form className={styles.form} onSubmit={e => { e.preventDefault(); if (!target) return; if (confirm !== 'merge') { setConfirm('merge'); return; } setConfirm(null); void run(async () => { onSelect(await actions.merge(item.id, target)); return 'Merged'; }); }}>
        <div className={styles.formHead}>
          <h3 className={styles.formTitle}>Merge into another item</h3>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">Esc</button>
        </div>
        <div className={styles.inline}>
          <Select block id={`${id}-t`} value={target} onChange={e => { setTarget(e.target.value); setConfirm(null); }} aria-label="Merge into" autoFocus>
            <option value="">Choose an item</option>
            {targets.map(i => <option key={i.id} value={i.id}>{SECTION_LABEL[i.state]}: {i.title.slice(0, 90)}</option>)}
          </Select>
          <Button type="submit" tone="primary" disabled={busy || !target}>{confirm === 'merge' ? 'Confirm merge' : 'Merge'}</Button>
        </div>
      </form>
      {item.sources.length > 1 ? (
        <form className={styles.form} onSubmit={e => { e.preventDefault(); if (!source) return; if (confirm !== 'split') { setConfirm('split'); return; } setConfirm(null); void run(async () => { onSelect(await actions.split(item.id, source)); return 'Split into its own item'; }); }}>
          <h3 className={styles.formTitle}>Split a source out</h3>
          <div className={styles.inline}>
            <Select block value={source} onChange={e => { setSource(e.target.value); setConfirm(null); }} aria-label="Source to split out">
              <option value="">Choose a source</option>
              {item.sources.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            </Select>
            <Button type="submit" disabled={busy || !source}>{confirm === 'split' ? 'Confirm split' : 'Split out'}</Button>
          </div>
        </form>
      ) : null}
      {confirm ? <p className={styles.hint} role="status">{confirm === 'merge' ? 'Moves every source of this item into the chosen item.' : 'Moves the chosen source into a new item.'} Press again to confirm.</p> : null}
      {note ? <p className={styles.note} data-bad={note.bad || undefined} role="status">{note.text}</p> : null}
    </div>
  );
}
