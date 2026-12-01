import { useState } from 'react';
import type { InboxItem, Outcome } from '../../../lib/api/types';
import { slackLink } from '../../../lib/format/slack-text';
import { slackSeconds, stamp } from '../../../lib/format/time';
import { Button } from '../../../ui/button/button';
import { SlackMark } from '../../../ui/glyphs/glyphs';
import { FieldLabel, TextAreaField } from '../../../ui/field/field';
import { Segmented } from '../../../ui/segmented/segmented';
import { Select } from '../../../ui/select/select';
import { useItemActions } from '../hooks/use-item-actions';
import { CloseButton } from './close-button';
import { submitOnMetaEnter, useSubmit } from './use-submit';
import styles from './composer.module.css';

const OUTCOMES: [Outcome, string][] = [['resolved', 'Resolved'], ['rejected', 'Rejected'], ['needs_clarification', 'Needs clarification']];

export function ReplyForm({ item, onClose }: { item: InboxItem; onClose: () => void }) {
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
        <CloseButton onClose={onClose} />
      </div>
      <div className={styles.grid2}>
        {sources.length > 1 ? (
          <FieldLabel label="Reply in">
            <Select label="Reply in" block value={sourceId} onChange={setSourceId}
              options={sources.map(s => ({ value: s.id, label: `${s.label}${s.fromTs ? ` ${stamp(slackSeconds(s.fromTs))}` : ''}` }))} />
          </FieldLabel>
        ) : null}
        <FieldLabel label="Outcome">
          <Segmented label="Outcome" stretch value={outcome} onChange={setOutcome} options={OUTCOMES.map(([value, label]) => ({ value, label }))} />
        </FieldLabel>
      </div>
      <TextAreaField label="Message" rows={3} value={text} onChange={setText} onKeyDown={submitOnMetaEnter} autoFocus />
      <div className={styles.formFoot}>
        {note ? <p className={styles.note} data-bad={note.bad || undefined} role="status">{note.text}</p> : <span />}
        <div className={styles.buttons}>
          <Button type="submit" isDisabled={busy || !sourceId} hint="⌘↵">Save draft</Button>
          <Button tone="primary" icon={<SlackMark />} isDisabled={!saved || !permalink || !text} onPress={() => void copyAndOpen()}>Copy and open Slack</Button>
        </div>
      </div>
    </form>
  );
}
