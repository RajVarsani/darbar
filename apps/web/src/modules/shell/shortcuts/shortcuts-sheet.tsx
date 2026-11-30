import { useEffect, useRef } from 'react';
import { Kbd } from '../../../ui/kbd/kbd';
import styles from './shortcuts-sheet.module.css';

const GROUPS: { title: string; keys: [string, string][] }[] = [
  { title: 'Anywhere', keys: [['g d', 'Desk'], ['g o', 'Orchestrators'], ['g m', 'Memory'], ['?', 'This sheet']] },
  { title: 'Desk', keys: [['j / k', 'Next / previous item'], ['1 to 5', 'Switch section'], ['e', 'Mark done or reopen'], ['z', 'Undo mark done'], ['s', 'Send to orchestrator'], ['r', 'Reply draft'], ['m', 'Merge or split'], ['/', 'Search'], ['esc', 'Close form']] },
  { title: 'Board', keys: [['1 to 5', 'Board, List, Feedback, Memory, Activity'], ['esc', 'Close task']] },
];

export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className={styles.sheet} onClose={onClose} onClick={e => { if (e.target === ref.current) onClose(); }} aria-label="Keyboard shortcuts">
      <h2 className={styles.title}>Keyboard shortcuts</h2>
      <div className={styles.groups}>
        {GROUPS.map(g => (
          <section key={g.title}>
            <h3 className={styles.group}>{g.title}</h3>
            <dl className={styles.list}>
              {g.keys.map(([k, v]) => (
                <div key={k} className={styles.row}><dt>{k.split(' ').map(p => p === '/' || p === 'to' ? <span key={p}> {p} </span> : <Kbd key={p}>{p}</Kbd>)}</dt><dd>{v}</dd></div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </dialog>
  );
}
