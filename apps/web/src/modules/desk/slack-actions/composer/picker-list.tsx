import { Hash, Lock, UsersThree, Megaphone } from '@phosphor-icons/react';
import { hueOf, initials } from '../../../../lib/format/hue';
import { safeHttps } from '../../../../lib/format/slack-text';
import type { Candidate } from './candidates';
import styles from './composer.module.css';

const TITLE = { '@': 'People and groups', '#': 'Channels', ':': 'Emoji' } as const;

function Lead({ c }: { c: Candidate }) {
  if (c.kind === 'emoji') {
    const src = safeHttps(c.avatarUrl);
    return src ? <img className={styles.pickEmojiImg} src={src} alt="" referrerPolicy="no-referrer" /> : <span className={styles.pickEmoji}>{c.glyph}</span>;
  }
  if (c.kind === 'channel') return <span className={styles.pickIcon}>{c.sub === 'private' ? <Lock weight="bold" /> : <Hash weight="bold" />}</span>;
  if (c.kind === 'group') return <span className={styles.pickIcon}><UsersThree weight="bold" /></span>;
  if (c.kind === 'special') return <span className={styles.pickIcon}><Megaphone weight="bold" /></span>;
  const src = safeHttps(c.avatarUrl);
  return src ? <img className={styles.pickAvatar} src={src} alt="" referrerPolicy="no-referrer" /> : <span className={styles.pickAvatar} style={{ background: hueOf(c.label) }}>{initials(c.label)}</span>;
}

// Slack's suggestion list over the box; the textarea keeps focus and drives it (combobox pattern)
export function PickerList({ kind, items, active, onHover, onChoose }: { kind: '@' | '#' | ':'; items: Candidate[]; active: number; onHover: (i: number) => void; onChoose: (c: Candidate) => void }) {
  return (
    <div className={styles.picker}>
      <p className={styles.pickTitle}>{TITLE[kind]}</p>
      <ul id="slack-picker" role="listbox" aria-label={TITLE[kind]} className={styles.pickList}>
        {items.map((c, i) => (
          <li key={c.key} id={`pick-${c.key}`} role="option" aria-selected={i === active} className={styles.pickRow} data-active={i === active || undefined}
            onMouseEnter={() => onHover(i)} onMouseDown={e => { e.preventDefault(); onChoose(c); }}>
            <Lead c={c} />
            <span className={styles.pickLabel}>{c.kind === 'channel' ? c.label : c.kind === 'group' || c.kind === 'special' ? `@${c.label}` : c.label}</span>
            {c.sub ? <span className={styles.pickSub}>{c.sub}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
