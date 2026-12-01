import { Button as HeroButton, Dropdown, ToggleButton } from '@heroui/react';
import { ArrowBendUpLeft, ArrowCounterClockwise, ArrowSquareOut, Check, DotsThree, GitMerge, Hourglass, PaperPlaneTilt, TerminalWindow } from '@phosphor-icons/react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { openT3 } from '../../../lib/format/t3-link';
import { OverlaySurface } from '../../../ui/motion/surface';
import { Tip } from '../../../ui/tooltip/tip';
import type { ComposerMode } from '../composer/composer';
import styles from './action-bar.module.css';

type Props = {
  mode: ComposerMode;
  onMode: (m: ComposerMode) => void;
  done: boolean;
  busy: boolean;
  canReply: boolean;
  canSend: boolean;
  canWait: boolean;
  source: string | null;
  t3: string | null;
  onDone: () => void;
  canGroup: boolean;
};

const open = (href: string | null) => { if (href) window.open(href, '_blank', 'noopener,noreferrer'); };

// one secondary action; `drop` is the order it leaves the bar as the pane narrows (1 first)
type Action = { id: string; label: string; key: string; icon: ReactNode; drop: 1 | 2 | 3; mode?: Exclude<ComposerMode, null>; run?: () => void };

function Body({ a }: { a: Action }) {
  return (
    <>
      <span className={styles.icon} aria-hidden="true">{a.icon}</span>
      <span className={styles.label} aria-hidden="true">{a.label}</span>
      <kbd className={styles.hint} aria-hidden="true">{a.key}</kbd>
    </>
  );
}

// Done stands alone as the primary; the rest sit in one group with the overflow at its end.
// The menu holds only what the bar has dropped (container queries on the pane) plus Merge or split.
export function ActionBar(p: Props) {
  const actions: Action[] = [
    ...(p.canReply ? [{ id: 'reply', label: 'Reply', key: 'R', icon: <ArrowBendUpLeft />, drop: 3 as const, mode: 'reply' as const }] : []),
    ...(p.canSend ? [{ id: 'send', label: 'Send', key: 'S', icon: <PaperPlaneTilt />, drop: 2 as const, mode: 'send' as const }] : []),
    ...(p.canWait ? [{ id: 'wait', label: 'Waiting', key: 'W', icon: <Hourglass />, drop: 1 as const, mode: 'wait' as const }] : []),
    ...(p.source ? [{ id: 'source', label: 'Source', key: 'O', icon: <ArrowSquareOut />, drop: 2 as const, run: () => open(p.source) }] : []),
    ...(p.t3 ? [{ id: 't3', label: 'T3', key: 'T', icon: <TerminalWindow />, drop: 1 as const, run: () => openT3(p.t3) }] : []),
  ];
  const bar = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const ids = actions.map(a => a.id).join(' ');
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const read = () => {
      const next = [...el.querySelectorAll<HTMLElement>('[data-action]')].filter(b => getComputedStyle(b).display === 'none').map(b => b.dataset.action ?? '');
      setHidden(h => (h.join() === next.join() ? h : next));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ids]);
  const menu = [...actions.filter(a => hidden.includes(a.id)), ...(p.canGroup ? [{ id: 'group', label: 'Merge or split…', key: '', icon: <GitMerge />, drop: 1 as const, mode: 'group' as const }] : [])];
  const pick = (id: string) => {
    const a = menu.find(x => x.id === id);
    if (a?.mode) p.onMode(p.mode === a.mode ? null : a.mode);
    else a?.run?.();
  };

  return (
    <div ref={bar} className={styles.bar}>
      <Tip content={`${p.done ? 'Reopen' : 'Done'} (E)`} placement="bottom">
        <HeroButton variant={p.done ? 'outline' : 'primary'} className={styles.primary} data-done={p.done || undefined} onPress={p.onDone} isDisabled={p.busy}>
          <span className={styles.icon} aria-hidden="true">{p.done ? <ArrowCounterClockwise /> : <Check weight="bold" />}</span>
          <span>{p.done ? 'Reopen' : 'Done'}</span>
          <kbd className={styles.hint} aria-hidden="true">E</kbd>
        </HeroButton>
      </Tip>
      {actions.length || menu.length ? (
        <div className={styles.group} role="group" aria-label="Item actions">
          {actions.map(a => (
            <Tip key={a.id} content={`${a.label} (${a.key})`} placement="bottom">
              {a.mode ? (
                <ToggleButton variant="ghost" className={styles.action} data-action={a.id} data-drop={a.drop} aria-label={a.label} isSelected={p.mode === a.mode} onChange={on => p.onMode(on ? a.mode! : null)}>
                  <Body a={a} />
                </ToggleButton>
              ) : (
                <HeroButton variant="ghost" className={styles.action} data-action={a.id} data-drop={a.drop} aria-label={a.label} onPress={a.run}>
                  <Body a={a} />
                </HeroButton>
              )}
            </Tip>
          ))}
          {menu.length ? (
            <>
              {hidden.length < actions.length ? <span className={styles.sep} aria-hidden="true" /> : null}
              <Dropdown>
                <Tip content="More actions" placement="bottom">
                  <HeroButton variant="ghost" isIconOnly className={styles.more} aria-label="More actions"><DotsThree weight="bold" /></HeroButton>
                </Tip>
                <Dropdown.Popover placement="bottom end" offset={6}>
                  <OverlaySurface>
                    <Dropdown.Menu aria-label="More actions" className={styles.menu} onAction={k => pick(String(k))}>
                      {menu.map(a => (
                        <Dropdown.Item key={a.id} id={a.id} textValue={a.label}>
                          <span className={styles.item}>
                            <span className={styles.icon} aria-hidden="true">{a.icon}</span>
                            <span>{a.label}</span>
                            {a.key ? <kbd className={styles.itemKey} aria-hidden="true">{a.key}</kbd> : <span />}
                          </span>
                        </Dropdown.Item>
                      ))}
                    </Dropdown.Menu>
                  </OverlaySurface>
                </Dropdown.Popover>
              </Dropdown>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
