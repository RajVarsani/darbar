import { Smiley } from '@phosphor-icons/react';
import { Popover } from '@heroui/react';
import { useState } from 'react';
import { IconButton } from '../../../ui/button/button';
import { OverlaySurface } from '../../../ui/motion/surface';
import { EmojiPicker } from './emoji-picker/emoji-picker';
import styles from './slack-actions.module.css';

// Slack's emoji picker behind a button: the reaction hover bar and the composer's emoji button
export function ReactionPicker({ onPick, label = 'Add reaction', icon, size = 28 }: { onPick: (name: string) => void; label?: string; icon?: React.ReactNode; size?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <IconButton label={label} size={size}>{icon ?? <Smiley />}</IconButton>
      <Popover.Content placement="top end" offset={6}>
        <OverlaySurface className={styles.picker}>
          <Popover.Dialog aria-label={label} className={styles.pickerDialog}>
            {open ? <EmojiPicker label={label} onPick={n => { onPick(n); setOpen(false); }} /> : null}
          </Popover.Dialog>
        </OverlaySurface>
      </Popover.Content>
    </Popover>
  );
}
