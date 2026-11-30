import { useId, useState } from 'react';
import type { InboxItem, OrchestratorRef } from '../../../lib/api/types';
import { Button } from '../../../ui/button/button';
import field from '../../../ui/field/field.module.css';
import { Select } from '../../../ui/select/select';
import { PaperPlaneTilt } from '@phosphor-icons/react';
import { useItemActions } from '../hooks/use-item-actions';
import { submitOnMetaEnter, useSubmit } from './use-submit';
import styles from './composer.module.css';

type Props = { item: InboxItem; orchestrators: OrchestratorRef[]; onClose: () => void };

export function SendForm({ item, orchestrators, onClose }: Props) {
  const id = useId();
  const actions = useItemActions();
  const { busy, note, run } = useSubmit();
  const [project, setProject] = useState(item.project ?? '');
  const [text, setText] = useState('');
  const [taskRef, setTaskRef] = useState('');

  return (
    <div className={styles.forms}>
      <form
        className={styles.form}
        onSubmit={e => { e.preventDefault(); if (project) void run(async () => `Sent as ${await actions.send(item.id, project, text.trim())}`); }}
      >
        <div className={styles.formHead}>
          <h3 className={styles.formTitle}>Send to orchestrator</h3>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">Esc</button>
        </div>
        <div className={styles.grid2}>
          <label className={field.label} htmlFor={`${id}-o`}>Orchestrator
            <Select block id={`${id}-o`} value={project} onChange={e => setProject(e.target.value)} autoFocus required>
              <option value="">Choose</option>
              {orchestrators.map(o => <option key={o.prefix} value={o.prefix}>{o.prefix} {o.name}</option>)}
            </Select>
          </label>
          <label className={field.label} htmlFor={`${id}-n`}>Note for the orchestrator
            <textarea id={`${id}-n`} className={field.textarea} rows={2} value={text} onChange={e => setText(e.target.value)} onKeyDown={submitOnMetaEnter} name="note" placeholder="Optional…" />
          </label>
        </div>
        <div className={styles.formFoot}>
          {note ? <p className={styles.note} data-bad={note.bad || undefined} role="status">{note.text}</p> : <span />}
          <Button type="submit" tone="primary" icon={<PaperPlaneTilt />} disabled={busy || !project} hint="⌘↵">Send</Button>
        </div>
      </form>
      <details className={styles.more}>
        <summary>Link an existing task instead</summary>
        <form className={styles.inline} onSubmit={e => { e.preventDefault(); void run(async () => { await actions.link(item.id, project || null, taskRef.trim() || null); return 'Link saved'; }); }}>
          <input className={field.input} name="taskRef" autoComplete="off" spellCheck={false} placeholder="Task, e.g. DAR-475…" value={taskRef} onChange={e => setTaskRef(e.target.value)} aria-label="Task reference" />
          <Button type="submit" disabled={busy || !project}>Save link</Button>
        </form>
      </details>
    </div>
  );
}
