import { useMemo, useState } from 'react';
import type { InboxItem } from '../../../lib/api/types';
import { slackSeconds, stamp } from '../../../lib/format/time';
import { Button } from '../../../ui/button/button';
import { Select } from '../../../ui/select/select';
import { useItemActions } from '../hooks/use-item-actions';
import { groupSources } from '../sources/source-groups';
import { ItemPicker } from './item-picker';
import { CloseButton } from './close-button';
import { useSubmit } from './use-submit';
import styles from './composer.module.css';

type Props = { item: InboxItem; allItems: InboxItem[]; onClose: () => void; onSelect: (id: string) => void };

export function GroupForm({ item, allItems, onClose, onSelect }: Props) {
  const actions = useItemActions();
  const { busy, note, run } = useSubmit();
  const [target, setTarget] = useState('');
  const [source, setSource] = useState('');
  const [confirm, setConfirm] = useState<'merge' | 'split' | null>(null);
  // a source by its native name (# channel, repo#n, issue id); sources of one thread get their start time
  const splitOptions = useMemo(() => {
    const groups = groupSources(item);
    return item.sources.map(src => {
      const g = groups.find(x => x.sources.some(y => y.id === src.id));
      const many = (g?.sources.length ?? 1) > 1 && src.fromTs;
      return { value: src.id, label: `${g?.label ?? src.label}${many ? ` · ${stamp(slackSeconds(src.fromTs!))}` : ''}` };
    });
  }, [item]);

  return (
    <div className={styles.forms}>
      <form className={styles.form} onSubmit={e => { e.preventDefault(); if (!target) return; if (confirm !== 'merge') { setConfirm('merge'); return; } setConfirm(null); void run(async () => { onSelect(await actions.merge(item.id, target)); return 'Merged'; }); }}>
        <div className={styles.formHead}>
          <h3 className={styles.formTitle}>Merge into another matter</h3>
          <CloseButton onClose={onClose} />
        </div>
        <div className={styles.inline}>
          <ItemPicker item={item} allItems={allItems} value={target} onChange={v => { setTarget(v); setConfirm(null); }} />
          <Button type="submit" tone="primary" isDisabled={busy || !target}>{confirm === 'merge' ? 'Confirm merge' : 'Merge'}</Button>
        </div>
      </form>
      {item.sources.length > 1 ? (
        <form className={styles.form} onSubmit={e => { e.preventDefault(); if (!source) return; if (confirm !== 'split') { setConfirm('split'); return; } setConfirm(null); void run(async () => { onSelect(await actions.split(item.id, source)); return 'Split into its own item'; }); }}>
          <h3 className={styles.formTitle}>Split a source out</h3>
          <div className={styles.inline}>
            <Select label="Source to split out" block placeholder="Choose a source" value={source} onChange={v => { setSource(v); setConfirm(null); }}
              options={splitOptions} />
            <Button type="submit" isDisabled={busy || !source}>{confirm === 'split' ? 'Confirm split' : 'Split out'}</Button>
          </div>
        </form>
      ) : null}
      {confirm ? <p className={styles.hint} role="status">{confirm === 'merge' ? 'Moves every source of this matter into the chosen matter.' : 'Moves the chosen source into a new matter.'} Press again to confirm.</p> : null}
      {note ? <p className={styles.note} data-bad={note.bad || undefined} role="status">{note.text}</p> : null}
    </div>
  );
}
