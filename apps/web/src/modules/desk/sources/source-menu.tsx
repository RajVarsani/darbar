import { Dropdown, Popover } from '@heroui/react';
import { useRef, useState } from 'react';
import type { InboxItem } from '../../../lib/api/types';
import { Button } from '../../../ui/button/button';
import { OverlaySurface } from '../../../ui/motion/surface';
import { ItemPicker } from '../composer/item-picker';
import type { SourceAction, SourceDrag } from './source-drag';
import styles from './tabs.module.css';

type Props = { item: InboxItem; allItems: InboxItem[]; target: { drag: SourceDrag; anchor: HTMLElement } | null; onClose: () => void; onAction: SourceAction };

// the source tab's context menu: Move to… / Copy to…, then the open-items picker (the keyboard path for DAR-529)
export function SourceMenu({ item, allItems, target, onClose, onAction }: Props) {
  const [kind, setKind] = useState<'move' | 'copy' | null>(null);
  const [to, setTo] = useState('');
  const anchor = useRef<HTMLElement | null>(null);
  // picking an action closes the menu too; that close must not end the flow
  const picked = useRef(false);
  anchor.current = target?.anchor ?? null;
  const close = () => { picked.current = false; setKind(null); setTo(''); onClose(); };
  if (!target) return null;
  return kind ? (
    <Popover isOpen onOpenChange={o => { if (!o) close(); }}>
      <Popover.Content triggerRef={anchor} placement="bottom start" offset={6}>
        <OverlaySurface className={styles.menuSurface}>
          <Popover.Dialog aria-label={`${kind === 'move' ? 'Move' : 'Copy'} ${target.drag.label} to`} className={styles.menuForm}>
            <p className={styles.menuTitle}>{kind === 'move' ? 'Move' : 'Copy'} {target.drag.label} to</p>
            <ItemPicker item={item} allItems={allItems} value={to} onChange={setTo} />
            <Button tone="primary" isDisabled={!to} onPress={() => { onAction(kind, target.drag, to); close(); }}>{kind === 'move' ? 'Move' : 'Copy'}</Button>
          </Popover.Dialog>
        </OverlaySurface>
      </Popover.Content>
    </Popover>
  ) : (
    <Dropdown isOpen onOpenChange={o => { if (!o && !picked.current) close(); }}>
      <Dropdown.Popover triggerRef={anchor} placement="bottom start">
        <OverlaySurface>
          <Dropdown.Menu aria-label={`${target.drag.label} actions`} autoFocus="first" onAction={k => { picked.current = true; setKind(k === 'copy' ? 'copy' : 'move'); }}>
            <Dropdown.Item id="move" textValue="Move to">Move to…</Dropdown.Item>
            <Dropdown.Item id="copy" textValue="Copy to">Copy to…</Dropdown.Item>
          </Dropdown.Menu>
        </OverlaySurface>
      </Dropdown.Popover>
    </Dropdown>
  );
}
