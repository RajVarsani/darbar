import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { PencilSimple, Target } from '@phosphor-icons/react';
import type { InboxItem, OrchestratorRef, Task } from '../../../lib/api/types';
import { t3Deeplink } from '../../../lib/format/t3-link';
import { rise } from '../../../lib/motion/spec';
import { Composer, type ComposerMode } from '../composer/composer';
import { activeGroup, groupSources, lastTs, sourceHrefOf } from '../sources/source-groups';
import { LivingText } from '../../../ui/living-text/living-text';
import { Pressable } from '../../../ui/pressable/pressable';
import { useRewriting } from '../../../lib/queries/use-desk-events';
import { SourceTabs } from '../sources/source-tabs';
import type { SourceAction } from '../sources/source-drag';
import { slackActionsOn } from '../../../lib/api/slack-actions';
import { doneWhenLine, headline, whyLine } from '../model/desk-model';
import { useItemActions } from '../hooks/use-item-actions';
import { ActionBar } from './action-bar';
import { MetaRow } from './meta-row';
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
  onSourceAction?: SourceAction;
};

// the thread root of the first source, so `o` opens the conversation rather than one reply
// the open tab's source (thread root, PR, issue), so `o` and Source follow the tab on screen
export const sourceHref = (i: InboxItem, picked: string | null) => activeGroup(groupSources(i), picked)?.href ?? sourceHrefOf(i.sources[0]);

// DAR-540: what finishes the matter, one line; Raj can rewrite it (then triage uses his words verbatim) or clear it back to the AI's
function DoneWhen({ item }: { item: InboxItem }) {
  const { setDoneWhen } = useItemActions();
  const text = doneWhenLine(item);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (draft === null) return;
    setSaving(true);
    try { await setDoneWhen(item.id, draft.trim().slice(0, 300)); setDraft(null); } finally { setSaving(false); }
  };
  if (draft !== null) {
    return (
      <form className={styles.doneWhen} data-editing="" onSubmit={e => { e.preventDefault(); void save(); }}>
        <span className={styles.doneWhenIcon} aria-hidden="true"><Target /></span>
        <span className={styles.doneWhenLabel}>Done when</span>
        <input className={styles.doneWhenInput} value={draft} maxLength={300} autoFocus aria-label="Done when" disabled={saving}
          onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setDraft(null); } }} />
      </form>
    );
  }
  if (!text) return null;
  return (
    <Pressable className={styles.doneWhen} onPress={() => setDraft(text)} aria-label={`Edit done when: ${text}`}>
      <span className={styles.doneWhenIcon} aria-hidden="true"><Target /></span>
      <span className={styles.doneWhenText}><span className={styles.doneWhenLabel}>Done when</span>{text}</span>
      <span className={styles.doneWhenEdit} aria-hidden="true">
        {item.doneWhenBy === 'raj' ? <span>Yours</span> : null}
        <span className={styles.doneWhenPencil}><PencilSimple /></span>
      </span>
    </Pressable>
  );
}

export function ItemPane(p: Props) {
  const { item } = p;
  const done = item.state === 'done';
  const hasSlack = item.sources.some(s => s.kind === 'slack');
  const why = whyLine(item, p.names);
  const title = headline(item, p.names);
  const rewriting = useRewriting(item.id);
  // tabs follow the latest activity across the item's sources, so a merge or move re-orders them
  const groups = useMemo(() => groupSources(item).toSorted((a, b) => lastTs(b) - lastTs(a)), [item]);
  return (
    <>
      <MetaRow item={item} groups={groups} rajNames={p.rajNames} onBack={p.onBack} />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={item.id} className={styles.body} initial={BODY.initial} animate={BODY.animate} exit={BODY.exit} transition={BODY.transition}>
          <header className={styles.head} data-tabs="">
            <LivingText as="h2" className={styles.ask} text={title} busy={rewriting} />
            {why ? <LivingText as="p" className={styles.raw} text={why} busy={rewriting} /> : null}
            <DoneWhen key={item.id} item={item} />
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
              canGroup={p.allItems.length > 1}
            />
            {item.taskRef ? <AgentStrip task={p.task} taskRef={item.taskRef} prefix={item.project} /> : null}
          </header>
          <SourceTabs item={item} groups={groups} names={p.names} rajNames={p.rajNames} picked={p.sourceTab} onPick={p.onSourceTab} onSourceAction={p.onSourceAction} />
        </motion.div>
      </AnimatePresence>
      <Composer key={item.id} item={item} mode={p.mode} onMode={p.onMode} allItems={p.allItems} orchestrators={p.orchestrators} onSelect={p.onSelect} rajNames={p.rajNames} />
    </>
  );
}
