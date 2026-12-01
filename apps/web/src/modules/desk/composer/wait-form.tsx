import { Input } from '@heroui/react';
import { useState } from 'react';
import type { InboxItem } from '../../../lib/api/types';
import { Button } from '../../../ui/button/button';
import { useItemActions } from '../hooks/use-item-actions';
import { CloseButton } from './close-button';
import { useSubmit } from './use-submit';
import styles from './composer.module.css';

// park the item on a named person; it returns when they post in the thread
export function WaitForm({ item, onClose, rajNames }: { item: InboxItem; onClose: () => void; rajNames: Set<string> }) {
  const actions = useItemActions();
  const { busy, note, run } = useSubmit();
  const lastOther = item.messages.toSorted((a, b) => Number(b.ts) - Number(a.ts)).find(m => m.userName && !m.via && !rajNames.has(m.userName))?.userName;
  const [who, setWho] = useState(item.waitingOn?.who ?? lastOther ?? '');
  return (
    <form className={styles.form} onSubmit={e => { e.preventDefault(); if (who.trim()) void run(async () => { await actions.waitOn(item.id, who.trim()); onClose(); }); }}>
      <div className={styles.formHead}>
        <h3 className={styles.formTitle}>Waiting on</h3>
        <CloseButton onClose={onClose} />
      </div>
      <div className={styles.inline}>
        <Input autoFocus aria-label="Person" placeholder="Name as it appears in Slack" value={who} onChange={e => setWho(e.target.value)} fullWidth />
        <Button type="submit" tone="primary" isDisabled={busy || !who.trim()} hint="↵">Wait</Button>
      </div>
      <div className={styles.formFoot}>
        {note ? <p className={styles.note} data-bad={note.bad || undefined} role="status">{note.text}</p> : <p className={styles.hint}>Comes back to Needs you when they reply.</p>}
        {item.waitingOn ? <Button tone="ghost" isDisabled={busy} onPress={() => void run(async () => { await actions.stopWaiting(item.id); onClose(); })}>Stop waiting</Button> : <span />}
      </div>
    </form>
  );
}
