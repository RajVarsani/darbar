import { Smiley } from '@phosphor-icons/react';
import { Popover } from '@heroui/react';
import { useState } from 'react';
import { IconButton } from '../../../ui/button/button';
import { OverlaySurface } from '../../../ui/motion/surface';
import { emoji } from '../sources/emoji';
import styles from './slack-actions.module.css';

const COMMON = ['white_check_mark', 'eyes', '+1', 'pray', 'raised_hands', 'tada', 'heart', 'joy', 'fire', 'ok_hand', '100', 'rocket'];
const KEY = 'darbar.recentReactions';

// recent picks are a per-viewer convenience
function recent(): string[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!emoji(x)).slice(0, 6) : []; } catch { return []; }
}
function remember(name: string) {
  try { localStorage.setItem(KEY, JSON.stringify([name, ...recent().filter(n => n !== name)].slice(0, 6))); } catch { /* storage blocked */ }
}

// Slack's hover "add reaction": recent first, then the common set
export function ReactionPicker({ onPick, label = 'Add reaction', icon }: { onPick: (name: string) => void; label?: string; icon?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const recents = recent();
  const names = [...recents, ...COMMON.filter(n => !recents.includes(n))];
  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <IconButton label={label} size={28}>{icon ?? <Smiley />}</IconButton>
      <Popover.Content placement="top end" offset={6}>
        <OverlaySurface className={styles.picker}>
          <Popover.Dialog aria-label={label} className={styles.pickerGrid}>
            {names.map(n => (
              <IconButton key={n} label={`:${n}:`} size={32} tip={false} onPress={() => { remember(n); onPick(n); setOpen(false); }}>
                <span className={styles.pickEmoji} aria-hidden="true">{emoji(n)}</span>
              </IconButton>
            ))}
          </Popover.Dialog>
        </OverlaySurface>
      </Popover.Content>
    </Popover>
  );
}
