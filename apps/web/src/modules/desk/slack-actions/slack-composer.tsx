import { PaperPlaneRight } from '@phosphor-icons/react';
import { Checkbox, TextArea, TextField } from '@heroui/react';
import { useState } from 'react';
import { useSWRConfig } from 'swr';
import { errorText } from '../../../lib/api/client';
import { sendReply } from '../../../lib/api/slack-actions';
import type { InboxItem, ItemMessage } from '../../../lib/api/types';
import { INBOX_KEY } from '../../../lib/queries/use-inbox';
import { IconButton } from '../../../ui/button/button';
import type { SourceGroup } from '../sources/source-groups';
import styles from './slack-actions.module.css';

type Props = { item: InboxItem; group: SourceGroup; onPosted: (m: ItemMessage) => void };

// Slack's reply box: sends only on an explicit Send press or ⌘↵, never on its own
export function SlackComposer({ item, group, onPosted }: Props) {
  const { mutate } = useSWRConfig();
  const draft = item.replyDraft && group.sources.some(s => s.id === item.replyDraft!.sourceId) && !item.replyDraft.sentAt ? item.replyDraft.text : '';
  const [text, setText] = useState(draft);
  const [also, setAlso] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const channel = group.label.startsWith('#') ? group.label : null;
  const inThread = !!group.source.threadTs;
  const ready = !!text.trim() && !busy;

  async function send() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const res = await sendReply({ itemId: item.id, sourceKey: group.key, text: text.trim(), ...(inThread && channel && also ? { alsoToChannel: true } : {}) });
      if (res?.message) onPosted(res.message);
      setText('');
      setAlso(false);
      await mutate(INBOX_KEY);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.composer} data-slack-composer="" onSubmit={e => { e.preventDefault(); void send(); }}>
      <div className={styles.box} data-busy={busy || undefined}>
        <TextField className={styles.field} aria-label={inThread ? 'Reply in thread' : `Message ${group.label}`} value={text} onChange={setText} isDisabled={busy}>
          <TextArea
            className={styles.input}
            rows={2}
            placeholder="Reply..."
            onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }}
          />
        </TextField>
        <div className={styles.toolbar}>
          {inThread && channel ? (
            <Checkbox className={styles.also} isSelected={also} onChange={setAlso} isDisabled={busy}>
              <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
              <Checkbox.Content>Also send to {channel}</Checkbox.Content>
            </Checkbox>
          ) : <span />}
          <span className={styles.send} data-ready={ready || undefined}>
            <IconButton label="Send (⌘↵)" size={30} onPress={() => void send()}><PaperPlaneRight weight="fill" /></IconButton>
          </span>
        </div>
      </div>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </form>
  );
}
