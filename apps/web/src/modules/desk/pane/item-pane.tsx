import { ArrowUpRight } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import type { InboxItem, OrchestratorRef, Task } from '../../../lib/api/types';
import { safeHttp, slackLink, slackText } from '../../../lib/format/slack-text';
import { t3Deeplink } from '../../../lib/format/t3-link';
import { ago, slackSeconds } from '../../../lib/format/time';
import { rise } from '../../../lib/motion/spec';
import { Chip } from '../../../ui/chip/chip';
import { Composer, type ComposerMode } from '../composer/composer';
import { MessageLog } from '../detail/message-log';
import { askLine } from '../model/desk-model';
import { ActionBar } from './action-bar';
import { AgentStrip } from './agent-strip';
import styles from './pane.module.css';

const BODY = rise(4);

type Props = {
  item: InboxItem;
  task: Task | undefined;
  allItems: InboxItem[];
  names: Record<string, string>;
  orchestrators: OrchestratorRef[];
  mode: ComposerMode;
  busy: boolean;
  onMode: (m: ComposerMode) => void;
  onDone: () => void;
  onBack: () => void;
  onSelect: (id: string) => void;
  rajNames: Set<string>;
};

export const sourceHref = (i: InboxItem) => {
  const s = i.sources[0];
  return s ? (s.kind === 'slack' ? slackLink(s.permalink) : safeHttp(s.permalink)) : null;
};

export function ItemPane(p: Props) {
  const { item } = p;
  const done = item.state === 'done';
  const hasSlack = item.sources.some(s => s.kind === 'slack');
  const raw = slackText(item.title, p.names).trim();
  const ask = askLine(item, p.names);
  return (
    <>
      <ActionBar
        mode={p.mode}
        onMode={p.onMode}
        done={done}
        busy={p.busy}
        canReply={hasSlack}
        canSend={!item.taskRef && !done}
        canWait={'turn' in item && !done}
        source={sourceHref(item)}
        t3={t3Deeplink(p.task?.t3Link)}
        onDone={p.onDone}
        onBack={p.onBack}
        canGroup={p.allItems.length > 1}
      />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={item.id} className={styles.body} initial={BODY.initial} animate={BODY.animate} exit={BODY.exit} transition={BODY.transition}>
          <header className={styles.head}>
            <h2 className={styles.ask}>{ask}</h2>
            {raw && raw !== ask ? <p className={styles.raw}>{raw}</p> : null}
            <p className={styles.metaLine}>
              {item.turnWhy ? <span>{item.waitingOn ? `Waiting on ${item.waitingOn.who}` : item.turnWhy}</span> : null}
              <time>{ago(slackSeconds(item.lastActivityTs))} ago</time>
            </p>
            <div className={styles.chips}>
              {item.sources.map(s => {
                const href = s.kind === 'slack' ? slackLink(s.permalink) : safeHttp(s.permalink);
                return <Chip key={s.id} href={href} external>{s.label}{href ? <ArrowUpRight aria-hidden="true" /> : null}</Chip>;
              })}
            </div>
            {item.taskRef ? <AgentStrip task={p.task} taskRef={item.taskRef} prefix={item.project} /> : null}
          </header>
          <MessageLog item={item} names={p.names} />
        </motion.div>
      </AnimatePresence>
      <Composer key={item.id} item={item} mode={p.mode} onMode={p.onMode} allItems={p.allItems} orchestrators={p.orchestrators} onSelect={p.onSelect} rajNames={p.rajNames} />
    </>
  );
}
