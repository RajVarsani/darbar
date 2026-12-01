import { toast } from '@heroui/react';
import { ArrowLeft, PaperPlaneTilt, TerminalWindow } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { useState } from 'react';
import type { DeskAsk } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { safeHttp } from '../../../lib/format/slack-text';
import { ago, isoSeconds } from '../../../lib/format/time';
import { rise } from '../../../lib/motion/spec';
import { Button, IconButton } from '../../../ui/button/button';
import { TextAreaField } from '../../../ui/field/field';
import { submitOnMetaEnter, useSubmit } from '../composer/use-submit';
import { useItemActions } from '../hooks/use-item-actions';
import styles from './pane.module.css';

const BODY = rise(4);

// an agent's question: read it, pick an option or type the answer, ⌘↵ sends it into the agent's thread
export function AskPane({ ask, onBack }: { ask: DeskAsk; onBack: () => void }) {
  const actions = useItemActions();
  const { busy, note, run } = useSubmit();
  const [answer, setAnswer] = useState('');
  const t3 = safeHttp(ask.t3Link);
  // the reload drops this ask and unmounts the pane, so the result goes to the shell toast
  const send = (text: string) => run(async () => {
    const r = await actions.answer(ask.taskRef, text);
    toast(r.delivered ? `${ask.taskRef}: answer sent to the agent` : `${ask.taskRef}: saved, delivery pending (${r.deliveryError ?? 'will retry'})`, { timeout: r.delivered ? 4000 : 10000 });
  });
  return (
    <>
      <div className={styles.bar} data-empty={t3 ? undefined : ''}>
        <IconButton className={styles.back} size={34} label="Back to list" onPress={onBack}><ArrowLeft /></IconButton>
        <div className={styles.actions} />
        <div className={styles.links}>
          {t3 ? <Button tone="ghost" size="sm" icon={<TerminalWindow />} hint="T" onPress={() => window.open(t3, '_blank', 'noopener,noreferrer')}>T3</Button> : null}
        </div>
      </div>
      <motion.div key={ask.id} className={styles.body} initial={BODY.initial} animate={BODY.animate} transition={BODY.transition}>
        <header className={styles.head}>
          <p className={styles.kicker}>{ask.orchestratorName} asks</p>
          <h2 className={styles.ask}>{ask.text}</h2>
          <p className={styles.metaLine}><span>{ask.taskRef} · {ask.taskTitle}</span><span>{STATUS_LABEL[ask.taskStatus] ?? ask.taskStatus}</span><time>{ago(isoSeconds(ask.askedAt))} ago</time></p>
          {ask.now ? <p className={styles.strip}><span className={styles.stripNow}>{ask.now.text}</span><time className={styles.stripAge}>{ago(isoSeconds(ask.now.at))}</time></p> : null}
        </header>
        <form className={styles.answer} onSubmit={e => { e.preventDefault(); if (answer.trim()) void send(answer.trim()); }}>
          {ask.options.length ? (
            <div className={styles.options}>
              {ask.options.map(o => <Button key={o} isDisabled={busy} onPress={() => void send(o)}>{o}</Button>)}
            </div>
          ) : null}
          <TextAreaField label="Answer" rows={3} value={answer} onChange={setAnswer} onKeyDown={submitOnMetaEnter} autoFocus={!ask.options.length} />
          <div className={styles.answerFoot}>
            {note ? <p className={styles.note} data-bad={note.bad || undefined} role="status">{note.text}</p> : <p className={styles.hint}>Goes into the agent's T3 thread.</p>}
            <Button type="submit" tone="primary" icon={<PaperPlaneTilt />} isDisabled={busy || !answer.trim()} hint="⌘↵">Answer</Button>
          </div>
        </form>
      </motion.div>
    </>
  );
}
