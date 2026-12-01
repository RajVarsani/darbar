import { useMemo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { InboxItem, OrchestratorRef, Task } from '../../../lib/api/types';
import { slackText } from '../../../lib/format/slack-text';
import { t3Deeplink } from '../../../lib/format/t3-link';
import { ago, slackSeconds } from '../../../lib/format/time';
import { rise } from '../../../lib/motion/spec';
import { Composer, type ComposerMode } from '../composer/composer';
import { activeGroup, groupSources, sourceHrefOf } from '../sources/source-groups';
import { SourceTabs } from '../sources/source-tabs';
import { slackActionsOn } from '../../../lib/api/slack-actions';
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
  sourceTab: string | null;
  onSourceTab: (key: string) => void;
};

// the thread root of the first source, so `o` opens the conversation rather than one reply
// the open tab's source (thread root, PR, issue), so `o` and Source follow the tab on screen
export const sourceHref = (i: InboxItem, picked: string | null) => activeGroup(groupSources(i), picked)?.href ?? sourceHrefOf(i.sources[0]);

export function ItemPane(p: Props) {
  const { item } = p;
  const done = item.state === 'done';
  const hasSlack = item.sources.some(s => s.kind === 'slack');
  const raw = slackText(item.title, p.names).trim();
  const ask = askLine(item, p.names);
  const groups = useMemo(() => groupSources(item), [item]);
  return (
    <>
      <ActionBar
        mode={p.mode}
        onMode={p.onMode}
        done={done}
        busy={p.busy}
        canReply={hasSlack && !slackActionsOn()}
        canSend={!item.taskRef && !done}
        canWait={'turn' in item && !done}
        source={sourceHref(item, p.sourceTab)}
        t3={t3Deeplink(p.task?.t3Link)}
        onDone={p.onDone}
        onBack={p.onBack}
        canGroup={p.allItems.length > 1}
      />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={item.id} className={styles.body} initial={BODY.initial} animate={BODY.animate} exit={BODY.exit} transition={BODY.transition}>
          <header className={styles.head} data-tabs="">
            <h2 className={styles.ask}>{ask}</h2>
            {raw && raw !== ask ? <p className={styles.raw}>{raw}</p> : null}
            <p className={styles.metaLine}>
              {item.turnWhy ? <span>{item.waitingOn ? `Waiting on ${item.waitingOn.who}` : item.turnWhy}</span> : null}
              <time>{ago(slackSeconds(item.lastActivityTs))} ago</time>
            </p>
            {item.taskRef ? <AgentStrip task={p.task} taskRef={item.taskRef} prefix={item.project} /> : null}
          </header>
          <SourceTabs item={item} groups={groups} names={p.names} rajNames={p.rajNames} picked={p.sourceTab} onPick={p.onSourceTab} />
        </motion.div>
      </AnimatePresence>
      <Composer key={item.id} item={item} mode={p.mode} onMode={p.onMode} allItems={p.allItems} orchestrators={p.orchestrators} onSelect={p.onSelect} rajNames={p.rajNames} />
    </>
  );
}
