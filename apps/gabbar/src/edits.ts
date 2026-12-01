import { fetchDarbar } from './agent';

// DAR-538: Slack edits and deletes reach Darbar's stored threads. Gabbar only forwards what Slack told it (message_changed,
// message_deleted, thread_broadcast edits); the server decides whether any thread or item holds the message. Intake-only:
// nothing here writes to Slack.

export type SlackEditReport = { channel: string; channelType: string; ts: string; threadTs?: string; text?: string; deleted: 'true' | 'false' };
const CHANNEL = /^[CDG][A-Z0-9]+$/;
const TS = /^\d+\.\d{6}$/;

/** The server payload for an edit or delete event, or null when the event is neither or changes no text (an unfurl). Pure. */
export function slackEditReport(m: any): SlackEditReport | null {
  if (!m || !CHANNEL.test(String(m.channel ?? ''))) return null;
  const base = { channel: String(m.channel), channelType: String(m.channel_type ?? 'channel') };
  const thread = (t: unknown, ts: string) => typeof t === 'string' && TS.test(t) && t !== ts ? { threadTs: t } : {};
  if (m.subtype === 'message_deleted') {
    const ts = String(m.deleted_ts ?? m.previous_message?.ts ?? '');
    if (!TS.test(ts)) return null;
    return { ...base, ts, ...thread(m.previous_message?.thread_ts, ts), deleted: 'true' };
  }
  if (m.subtype === 'message_changed') {
    const msg = m.message ?? {};
    const ts = String(msg.ts ?? '');
    const text = String(msg.text ?? '').trim();
    if (!TS.test(ts) || !text || text === String(m.previous_message?.text ?? '').trim()) return null;
    return { ...base, ts, ...thread(msg.thread_ts, ts), text, deleted: 'false' };
  }
  return null;
}

/** Forward an edit or delete event; returns false when it was neither. Errors are logged, never thrown. */
export async function forwardSlackEdit(m: any): Promise<boolean> {
  const report = slackEditReport(m);
  if (!report) return false;
  const res = await fetchDarbar('/inbox/gabbar/edit', 'POST', report);
  const changed = res.reachable ? (res.json as { threads?: number; items?: number }) : null;
  console.log(`gabbar: ${report.deleted === 'true' ? 'delete' : 'edit'} ch=${report.channel} ts=${report.ts} -> ${changed ? `threads=${changed.threads ?? 0} items=${changed.items ?? 0}` : 'darbar unreachable'}`);
  return true;
}
