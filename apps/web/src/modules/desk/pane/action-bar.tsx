import { Dropdown } from '@heroui/react';
import { ArrowBendUpLeft, ArrowCounterClockwise, ArrowLeft, ArrowSquareOut, Check, DotsThree, Hourglass, PaperPlaneTilt, TerminalWindow } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { Button, IconButton, Toggle } from '../../../ui/button/button';
import { OverlaySurface } from '../../../ui/motion/surface';
import type { ComposerMode } from '../composer/composer';
import styles from './pane.module.css';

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

import { openT3 } from '../../../lib/format/t3-link';
const open = (href: string | null) => { if (href) window.open(href, '_blank', 'noopener,noreferrer'); };

// one row of actions, each with its key
export function ActionBar(p: Props) {
  const toggle = (m: Exclude<ComposerMode, null>, icon: ReactNode, label: string, hint: string) => (
    <Toggle tone="ghost" icon={icon} hint={hint} isSelected={p.mode === m} onChange={on => p.onMode(on ? m : null)}>{label}</Toggle>
  );
  return (
    <div className={styles.bar}>
      <IconButton className={styles.back} size={34} label="Back to list" onPress={p.onBack}><ArrowLeft /></IconButton>
      <div className={styles.actions}>
        {p.canReply ? toggle('reply', <ArrowBendUpLeft />, 'Reply', 'R') : null}
        {p.canSend ? toggle('send', <PaperPlaneTilt />, 'Send', 'S') : null}
        {p.canWait ? toggle('wait', <Hourglass />, 'Waiting', 'W') : null}
        <Button tone={p.done ? 'default' : 'primary'} icon={p.done ? <ArrowCounterClockwise /> : <Check />} hint="E" onPress={p.onDone} isDisabled={p.busy}>{p.done ? 'Reopen' : 'Done'}</Button>
      </div>
      <div className={styles.links}>
        {p.source ? <Button tone="ghost" icon={<ArrowSquareOut />} hint="O" onPress={() => open(p.source)}>Source</Button> : null}
        {p.t3 ? <Button tone="ghost" icon={<TerminalWindow />} hint="T" onPress={() => openT3(p.t3)}>T3</Button> : null}
        {p.canGroup ? (
          <Dropdown>
            <IconButton label="More" size={32}><DotsThree weight="bold" /></IconButton>
            <Dropdown.Popover placement="bottom end">
              <OverlaySurface>
                <Dropdown.Menu aria-label="More actions" onAction={() => p.onMode('group')}>
                  <Dropdown.Item id="group" textValue="Merge or split">Merge or split…</Dropdown.Item>
                </Dropdown.Menu>
              </OverlaySurface>
            </Dropdown.Popover>
          </Dropdown>
        ) : null}
      </div>
    </div>
  );
}
