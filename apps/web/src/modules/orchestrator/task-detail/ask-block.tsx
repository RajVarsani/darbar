import { toast } from '@heroui/react';
import { PaperPlaneTilt } from '@phosphor-icons/react';
import { useState } from 'react';
import type { Task } from '../../../lib/api/types';
import { ago, isoSeconds } from '../../../lib/format/time';
import { Button } from '../../../ui/button/button';
import { TextAreaField } from '../../../ui/field/field';
import { submitOnMetaEnter, useSubmit } from '../../desk/composer/use-submit';
import { useItemActions } from '../../desk/hooks/use-item-actions';
import { Markdown } from '../../../ui/markdown/markdown';
import styles from './task-detail.module.css';

// the task's open ask, answered in place; ⌘↵ sends it into the agent's thread
export function AskBlock({ task }: { task: Task }) {
  const ask = task.ask!;
  const actions = useItemActions();
  const { busy, note, run } = useSubmit();
  const [answer, setAnswer] = useState('');
  // the refresh removes this block once the ask is answered, so the result goes to the shell toast
  const send = (text: string) => run(async () => {
    const r = await actions.answer(task.shortId, text);
    toast(r.delivered ? `${task.shortId}: answer sent to the agent` : `${task.shortId}: saved, delivery pending (${r.deliveryError ?? 'will retry'})`, { timeout: r.delivered ? 4000 : 10000 });
  });
  return (
    <form className={styles.askBlock} onSubmit={e => { e.preventDefault(); if (answer.trim()) void send(answer.trim()); }}>
      <p className={styles.askHead}>Asks you <time>{ago(isoSeconds(ask.askedAt))} ago</time></p>
      <Markdown breaks className={styles.askText} text={ask.text} />
      {ask.options?.length ? <div className={styles.askOptions}>{ask.options.map(o => <Button key={o} size="sm" isDisabled={busy} onPress={() => void send(o)}>{o}</Button>)}</div> : null}
      <TextAreaField label="Answer" rows={2} value={answer} onChange={setAnswer} onKeyDown={submitOnMetaEnter} />
      <div className={styles.askFoot}>
        {note ? <p className={styles.askNote} data-bad={note.bad || undefined} role="status">{note.text}</p> : <span />}
        <Button type="submit" tone="primary" size="sm" icon={<PaperPlaneTilt />} isDisabled={busy || !answer.trim()} hint="⌘↵">Answer</Button>
      </div>
    </form>
  );
}
