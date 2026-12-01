import { ArrowSquareOut } from '@phosphor-icons/react';
import { Tabs } from '@heroui/react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useRef } from 'react';
import type { InboxItem } from '../../../lib/api/types';
import { useHotkeys } from '../../../lib/keys/use-hotkeys';
import { fade } from '../../../lib/motion/spec';
import { ButtonLink } from '../../../ui/button/button';
import { EmptyState } from '../../../ui/empty-state/empty-state';
import { SourceIcon } from '../../../ui/glyphs/glyphs';
import { Glide } from '../../../ui/motion/glide';
import { LinearView } from './linear/linear-view';
import type { Directory } from './mrkdwn';
import { PrView } from './pr/pr-view';
import { SlackThread } from './slack-thread';
import { slackActionsOn } from '../../../lib/api/slack-actions';
import { useSlackDirectory } from '../../../lib/api/slack-directory';
import { LiveThread } from '../slack-actions/live-thread';
import { activeGroup, toneOf, type SourceGroup } from './source-groups';
import styles from './tabs.module.css';

type Props = { item: InboxItem; groups: SourceGroup[]; names: Record<string, string>; rajNames: Set<string>; picked: string | null; onPick: (key: string) => void };

// Slack shows `# channel` with the mark, so the tab drops the leading #
const tabLabel = (g: SourceGroup) => g.kind === 'slack' && g.label.startsWith('#') ? g.label.slice(1) : g.label;
// threads sharing a channel name are told apart by when each started
function rootStamp(g: SourceGroup) {
  const ts = Number(g.source.threadTs ?? g.messages[0]?.ts ?? g.source.fromTs ?? 0);
  if (!ts) return '';
  const d = new Date(ts * 1000);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}
const APP: Record<SourceGroup['kind'], string> = { slack: 'Slack', github: 'GitHub', linear: 'Linear', other: 'source' };

// one tab per source (Slack thread, PR, Linear issue); the selected tab draws that source natively
export function SourceTabs({ item, groups, names, rajNames, picked, onPick }: Props) {
  const selected = activeGroup(groups, picked)?.key ?? null;
  const panel = useRef<HTMLDivElement>(null);
  const { directory } = useSlackDirectory();
  const customEmoji = directory?.emoji;
  const dir = useMemo<Directory>(() => {
    const self = new Set(Object.entries(names).filter(([, n]) => rajNames.has(n)).map(([id]) => id));
    for (const [id, u] of Object.entries(item.users ?? {})) if (rajNames.has(u.name)) self.add(id);
    const emoji = Object.fromEntries((customEmoji ?? []).map(e => [e.name, { url: e.url, aliasOf: e.aliasOf ?? null }]));
    return { users: item.users ?? {}, channels: item.channels ?? {}, names, self, emoji };
  }, [item.users, item.channels, names, rajNames, customEmoji]);

  // a thread opens at its latest message; the selected tab scrolls into the strip
  useEffect(() => { const el = panel.current; if (el) el.scrollTop = el.scrollHeight; }, [selected, item.messages.length]);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const tab = document.querySelector<HTMLElement>(`[data-source-tab="${CSS.escape(selected ?? '')}"]`);
      const strip = tab?.parentElement?.parentElement;
      if (tab && strip) strip.scrollTo({ left: Math.max(0, tab.offsetLeft - 24) });
    });
    return () => cancelAnimationFrame(id);
  }, [selected]);

  const step = (delta: number) => {
    if (groups.length < 2) return;
    const at = groups.findIndex(g => g.key === selected);
    onPick(groups[(at + delta + groups.length) % groups.length]!.key);
  };
  useHotkeys({ '[': () => step(-1), ']': () => step(1) });

  const dupes = new Set(groups.map(tabLabel).filter((l, i, all) => all.indexOf(l) !== i));
  if (!groups.length || !selected) return <EmptyState title="No sources">This item has no linked thread, PR or issue.</EmptyState>;
  const glide = `source-tab-${item.id}`;
  const live = slackActionsOn();
  return (
    <Tabs variant="secondary" className={styles.tabs} selectedKey={selected} onSelectionChange={k => onPick(String(k))}>
      <Tabs.ListContainer className={styles.strip}>
        <Tabs.List aria-label="Sources" className={styles.list}>
          {groups.map(g => (
            <Tabs.Tab key={g.key} id={g.key} className={styles.tab} data-source-tab={g.key}>
              {g.key === selected ? <Glide id={glide} tone="line" /> : null}
              <span className={styles.mark} style={{ color: toneOf(g.source) }}><SourceIcon source={g.source} size={13} /></span>
              <span className={styles.label}>{tabLabel(g)}</span>
              {dupes.has(tabLabel(g)) && rootStamp(g) ? <span className={styles.when}>{rootStamp(g)}</span> : null}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs.ListContainer>
      {groups.map(g => {
        const ref = g.key === selected ? panel : undefined;
        const open = g.kind === 'slack' && g.href ? (
          <div className={styles.open}><ButtonLink href={g.href} icon={<ArrowSquareOut />} quiet>Open in {APP[g.kind]}</ButtonLink></div>
        ) : null;
        return (
          <Tabs.Panel key={g.key} id={g.key} className={styles.panel}>
            <motion.div className={styles.view} initial={fade.initial} animate={fade.animate} transition={fade.transition}>
              {g.kind === 'slack' && live ? <LiveThread item={item} group={g} dir={dir} head={open} scrollRef={ref} scrollClass={styles.scroll} /> : (
                <div className={styles.scroll} ref={ref}>
                  {open}
                  {g.kind === 'slack' ? <SlackThread group={g} dir={dir} />
                    : g.kind === 'github' ? <PrView item={item} group={g} />
                    : <LinearView item={item} group={g} />}
                </div>
              )}
            </motion.div>
          </Tabs.Panel>
        );
      })}
    </Tabs>
  );
}
