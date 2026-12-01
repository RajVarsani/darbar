import { Button as HeroButton, Dropdown, ToggleButton } from '@heroui/react';
import { ArrowBendUpLeft, ArrowCounterClockwise, ArrowLeft, ArrowSquareOut, Check, DotsThree, GitMerge, Hourglass, PaperPlaneTilt, TerminalWindow } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { openT3 } from '../../../lib/format/t3-link';
import { IconButton } from '../../../ui/button/button';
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
  onBack: () => void;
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

// Done keeps its label; the rest lose hints, then labels, then leave for the menu (container queries on the pane).
// The menu always lists every action, so nothing the bar hides is ever out of reach.
export function ActionBar(p: Props) {
  const actions: Action[] = [
    ...(p.canReply ? [{ id: 'reply', label: 'Reply', key: 'R', icon: <ArrowBendUpLeft />, drop: 3 as const, mode: 'reply' as const }] : []),
    ...(p.canSend ? [{ id: 'send', label: 'Send', key: 'S', icon: <PaperPlaneTilt />, drop: 2 as const, mode: 'send' as const }] : []),
    ...(p.canWait ? [{ id: 'wait', label: 'Waiting', key: 'W', icon: <Hourglass />, drop: 1 as const, mode: 'wait' as const }] : []),
    ...(p.source ? [{ id: 'source', label: 'Source', key: 'O', icon: <ArrowSquareOut />, drop: 2 as const, run: () => open(p.source) }] : []),
    ...(p.t3 ? [{ id: 't3', label: 'T3', key: 'T', icon: <TerminalWindow />, drop: 1 as const, run: () => openT3(p.t3) }] : []),
  ];
  const menu = [...actions, ...(p.canGroup ? [{ id: 'group', label: 'Merge or split…', key: '', icon: <GitMerge />, drop: 1 as const, mode: 'group' as const }] : [])];
  const pick = (id: string) => {
    const a = menu.find(x => x.id === id);
    if (a?.mode) p.onMode(p.mode === a.mode ? null : a.mode);
    else a?.run?.();
  };

  return (
    <div className={styles.bar}>
      <span className={styles.back}><IconButton size={34} label="Back to list" onPress={p.onBack}><ArrowLeft /></IconButton></span>
      <Tip content={`${p.done ? 'Reopen' : 'Done'} (E)`} placement="bottom">
        <HeroButton variant={p.done ? 'outline' : 'primary'} className={styles.primary} onPress={p.onDone} isDisabled={p.busy}>
          <span className={styles.icon} aria-hidden="true">{p.done ? <ArrowCounterClockwise /> : <Check />}</span>
          <span>{p.done ? 'Reopen' : 'Done'}</span>
          <kbd className={styles.hint} aria-hidden="true">E</kbd>
        </HeroButton>
      </Tip>
      <div className={styles.secondary}>
        {actions.map(a => (
          <Tip key={a.id} content={`${a.label} (${a.key})`} placement="bottom">
            {a.mode ? (
              <ToggleButton variant="ghost" className={styles.action} data-drop={a.drop} aria-label={a.label} isSelected={p.mode === a.mode} onChange={on => p.onMode(on ? a.mode! : null)}>
                <Body a={a} />
              </ToggleButton>
            ) : (
              <HeroButton variant="ghost" className={styles.action} data-drop={a.drop} aria-label={a.label} onPress={a.run}>
                <Body a={a} />
              </HeroButton>
            )}
          </Tip>
        ))}
      </div>
      <Dropdown>
        <IconButton label="More actions" size={32}><DotsThree weight="bold" /></IconButton>
        <Dropdown.Popover placement="bottom end">
          <OverlaySurface>
            <Dropdown.Menu aria-label="More actions" onAction={k => pick(String(k))}>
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
    </div>
  );
}
