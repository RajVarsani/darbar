import { Disclosure, Input } from '@heroui/react';
import { PaperPlaneTilt } from '@phosphor-icons/react';
import { useState } from 'react';
import type { InboxItem, OrchestratorRef } from '../../../lib/api/types';
import { Button } from '../../../ui/button/button';
import { FieldLabel, TextAreaField } from '../../../ui/field/field';
import { Select } from '../../../ui/select/select';
import { useItemActions } from '../hooks/use-item-actions';
import { CloseButton } from './close-button';
import { submitOnMetaEnter, useSubmit } from './use-submit';
import styles from './composer.module.css';

type Props = { item: InboxItem; orchestrators: OrchestratorRef[]; onClose: () => void };

export function SendForm({ item, orchestrators, onClose }: Props) {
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
          <CloseButton onClose={onClose} />
        </div>
        <div className={styles.grid2}>
          <FieldLabel label="Orchestrator">
            <Select label="Orchestrator" block autoFocus placeholder="Choose" value={project} onChange={setProject}
              options={orchestrators.map(o => ({ value: o.prefix, label: `${o.prefix} ${o.name}` }))} />
          </FieldLabel>
          <TextAreaField label="Note for the orchestrator" rows={2} value={text} onChange={setText} onKeyDown={submitOnMetaEnter} name="note" placeholder="Optional…" />
        </div>
        <div className={styles.formFoot}>
          {note ? <p className={styles.note} data-bad={note.bad || undefined} role="status">{note.text}</p> : <span />}
          <Button type="submit" tone="primary" icon={<PaperPlaneTilt />} isDisabled={busy || !project} hint="⌘↵">Send</Button>
        </div>
      </form>
      <Disclosure className={styles.more}>
        <Disclosure.Heading>
          <Disclosure.Trigger>Link an existing task instead<Disclosure.Indicator /></Disclosure.Trigger>
        </Disclosure.Heading>
        <Disclosure.Content>
          <Disclosure.Body>
            <form className={styles.inline} onSubmit={e => { e.preventDefault(); void run(async () => { await actions.link(item.id, project || null, taskRef.trim() || null); return 'Link saved'; }); }}>
              <Input name="taskRef" autoComplete="off" spellCheck={false} placeholder="Task, e.g. DAR-475…" value={taskRef} onChange={e => setTaskRef(e.target.value)} aria-label="Task reference" fullWidth />
              <Button type="submit" isDisabled={busy || !project}>Save link</Button>
            </form>
          </Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
    </div>
  );
}
