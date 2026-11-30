import { useId, useState } from 'react';
import type { InboxItem, Outcome } from '../../../lib/api/types';
import { slackLink } from '../../../lib/format/slack-text';
import { slackSeconds, stamp } from '../../../lib/format/time';
import { Button } from '../../../ui/button/button';
import { SlackMark } from '../../../ui/glyphs/glyphs';
import field from '../../../ui/field/field.module.css';
import { Segmented } from '../../../ui/segmented/segmented';
import { Select } from '../../../ui/select/select';
import { useItemActions } from '../hooks/use-item-actions';
import { submitOnMetaEnter, useSubmit } from './use-submit';
import styles from './composer.module.css';

const OUTCOMES: [Outcome, string][] = [['resolved', 'Resolved'], ['rejected', 'Rejected'], ['needs_clarification', 'Needs clarification']];

export function ReplyForm({ item, onClose }: { item: InboxItem; onClose: () => void }) {
  const id = useId();
  const actions = useItemActions();
  const { busy, note, setNote, run } = useSubmit();
  const sources = item.sources.filter(s => s.kind === 'slack');
  const draft = item.replyDraft;
  const [sourceId, setSourceId] = useState(draft?.sourceId ?? sources.at(-1)?.id ?? '');
  const [outcome, setOutcome] = useState<Outcome>(draft?.outcome ?? 'resolved');
  const [text, setText] = useState(draft?.text ?? '');
  const saved = !!draft && draft.text === text && draft.sourceId === sourceId && draft.outcome === outcome;
  const permalink = slackLink(sources.find(s => s.id === sourceId)?.permalink);

  async function copyAndOpen() {
    if (!permalink) return;
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    try {
      await navigator.clipboard.writeText(text);
      if (tab) tab.location.href = permalink;
      setNote({ text: 'Draft copied. Paste it into Slack to send.' });
    } catch {
      tab?.close();
      setNote({ text: 'Clipboard unavailable. Copy the draft by hand and open the source.', bad: true });
    }
  }

  return (
    <form className={styles.form} onSubmit={e => { e.preventDefault(); void run(async () => { await actions.settle(item.id, outcome, sourceId, text.trim()); return 'Draft saved'; }); }}>
      <div className={styles.formHead}>
        <h3 className={styles.formTitle}>Reply draft</h3>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close">Esc</button>
      </div>
      <div className={styles.grid2}>
        <label className={field.label} htmlFor={`${id}-s`}>Reply in
          <Select block id={`${id}-s`} value={sourceId} onChange={e => setSourceId(e.target.value)}>
            {sources.map(s => <option key={s.id} value={s.id}>{s.label}{s.fromTs ? ` ${stamp(slackSeconds(s.fromTs))}` : ''}</option>)}
          </Select>
        </label>
        <div className={field.label}>Outcome
          <Segmented label="Outcome" stretch value={outcome} onChange={setOutcome} options={OUTCOMES.map(([value, label]) => ({ value, label }))} />
        </div>
      </div>
      <label className={field.label} htmlFor={`${id}-t`}>Message
        <textarea id={`${id}-t`} className={field.textarea} rows={3} value={text} onChange={e => setText(e.target.value)} onKeyDown={submitOnMetaEnter} autoFocus />
      </label>
      <div className={styles.formFoot}>
        {note ? <p className={styles.note} data-bad={note.bad || undefined} role="status">{note.text}</p> : <p className={styles.hint}>You send it in Slack. Darbar never posts for you.</p>}
        <div className={styles.buttons}>
          <Button type="submit" disabled={busy || !sourceId} hint="⌘↵">Save draft</Button>
          <Button tone="primary" icon={<SlackMark />} disabled={!saved || !permalink || !text} onClick={copyAndOpen}>Copy and open Slack</Button>
        </div>
      </div>
    </form>
  );
}
