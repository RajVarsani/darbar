import type { ItemMessage, SlackPerson, SlackReaction } from '../../../lib/api/types';
import { hueOf, initials } from '../../../lib/format/hue';
import { own, ownText } from '../../../lib/format/own';
import { safeHttps } from '../../../lib/format/slack-text';
import { slackSeconds, stamp } from '../../../lib/format/time';
import { Pressable } from '../../../ui/pressable/pressable';
import { HoverTip } from '../../../ui/tooltip/tip';
import { ReactionPicker } from '../slack-actions/reaction-picker';
import { EmojiMark, Mrkdwn, type Directory } from './mrkdwn';
import { RichText } from './rich-text';
import { fileOnlyText, SlackFiles } from './slack-files';
import type { SourceGroup } from './source-groups';
import styles from './slack.module.css';

const GAP_SECONDS = 300;

const clock = (s: number) => new Date(s * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
function when(s: number) {
  const d = new Date(s * 1000);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return clock(s);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} at ${clock(s)}`;
}

function personOf(m: ItemMessage, dir: Directory): SlackPerson {
  if (m.author && typeof m.author.name === 'string') return { name: m.author.name, avatarUrl: m.author.avatarUrl };
  const known = own(dir.users, m.user);
  return { name: known?.name ?? m.userName ?? ownText(dir.names, m.user) ?? 'Unknown', avatarUrl: known?.avatarUrl ?? null };
}

function Avatar({ person }: { person: SlackPerson }) {
  const src = safeHttps(person.avatarUrl);
  if (src) return <img className={styles.avatar} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />;
  return <span className={styles.avatar} data-initials="" style={{ background: hueOf(person.name) }} aria-hidden="true">{initials(person.name)}</span>;
}

// present when Raj can react from the Desk (DAR-504): pills toggle his own, the hover bar adds one
export type React_ = (m: ItemMessage, name: string, on: boolean) => void;

function Reactions({ m, reactions, dir, onReact }: { m: ItemMessage; reactions: SlackReaction[]; dir: Directory; onReact?: React_ }) {
  return (
    <div className={styles.reactions}>
      {reactions.map(r => {
        const who = r.users.map(u => own(dir.users, u)?.name ?? ownText(dir.names, u) ?? u);
        const mine = r.users.some(u => dir.self.has(u));
        const body = (
          <>
            <EmojiMark name={r.name} dir={dir} />
            <span className={styles.reactionCount}>{r.count ?? r.users.length}</span>
          </>
        );
        const tip = `${who.join(', ')} reacted with :${r.name}:`;
        return onReact ? (
          <HoverTip key={r.name} content={tip}>
            <Pressable className={styles.reaction} data-self={mine || undefined} aria-pressed={mine} aria-label={`${mine ? 'Remove' : 'Add'} :${r.name}:`} onPress={() => onReact(m, r.name, !mine)}>{body}</Pressable>
          </HoverTip>
        ) : (
          <HoverTip key={r.name} className={styles.reaction} data-self={mine || undefined} content={tip}>{body}</HoverTip>
        );
      })}
    </div>
  );
}

type Run = { key: string; person: SlackPerson; app: boolean; messages: ItemMessage[] };

// Slack folds consecutive messages from one author within five minutes under one header
function runs(messages: ItemMessage[], dir: Directory): Run[] {
  const out: Run[] = [];
  for (const m of messages) {
    const person = personOf(m, dir);
    const app = !!m.bot || m.via === 'gabbar';
    const prev = out.at(-1);
    const last = prev?.messages.at(-1);
    if (prev && last && prev.person.name === person.name && prev.app === app && Number(m.ts) - Number(last.ts) < GAP_SECONDS) prev.messages.push(m);
    else out.push({ key: m.ts, person, app, messages: [m] });
  }
  return out;
}

function Message({ m, head, run, dir, onReact, itemId }: { m: ItemMessage; head: boolean; run: Run; dir: Directory; onReact?: React_; itemId: string }) {
  const s = slackSeconds(m.ts);
  return (
    <div className={styles.message} data-head={head || undefined}>
      <div className={styles.gutter}>
        {head ? <Avatar person={run.person} /> : <HoverTip className={styles.hoverTime} content={stamp(s)}><time>{clock(s)}</time></HoverTip>}
      </div>
      <div className={styles.content}>
        {head ? (
          <div className={styles.meta}>
            <b className={styles.name}>{run.person.name}</b>
            {run.app ? <span className={styles.app}>APP</span> : null}
            <HoverTip className={styles.time} content={stamp(s)}><time>{when(s)}</time></HoverTip>
          </div>
        ) : null}
        {m.files?.length && fileOnlyText(m.text ?? '') ? null : m.blocks?.length ? <RichText blocks={m.blocks} dir={dir} /> : <Mrkdwn text={m.text ?? ''} dir={dir} />}
        {m.files?.length ? <SlackFiles itemId={itemId} files={m.files} /> : null}
        {m.reactions?.length ? <Reactions m={m} reactions={m.reactions} dir={dir} onReact={onReact} /> : null}
      </div>
      {onReact ? <div className={styles.hoverBar}><ReactionPicker size={24} onPick={name => onReact(m, name, true)} /></div> : null}
    </div>
  );
}

// a Slack thread as Slack draws it: header, root message, a replies rule, then the replies
export function SlackThread({ itemId, group, dir, onReact }: { itemId: string; group: SourceGroup; dir: Directory; onReact?: React_ }) {
  const root = group.source.threadTs;
  const rootAt = root ? group.messages.findIndex(m => m.ts === root) : -1;
  const head = rootAt >= 0 ? group.messages.slice(0, rootAt + 1) : [];
  const replies = rootAt >= 0 ? group.messages.slice(rootAt + 1) : group.messages;
  const draw = (list: ItemMessage[]) => runs(list, dir).map(r => r.messages.map((m, i) => <Message key={m.ts} m={m} head={i === 0} run={r} dir={dir} onReact={onReact} itemId={itemId} />));
  return (
    <section className={styles.thread} id={`source-${group.key}`} aria-label={`Slack ${group.label}`}>
      {!group.messages.length ? <p className={styles.none}>No retained messages. Open the thread in Slack to read it.</p> : null}
      {draw(head)}
      {head.length && replies.length ? <p className={styles.replies}><span>{replies.length} {replies.length === 1 ? 'reply' : 'replies'}</span></p> : null}
      {draw(replies)}
    </section>
  );
}
