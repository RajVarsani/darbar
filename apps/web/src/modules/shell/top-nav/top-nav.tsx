import { CrownSimple, Question } from '@phosphor-icons/react';
import { useMemo } from 'react';
import { Link, useLocation } from 'wouter';
import { useOpenTasks, useOrchestrators } from '../../../lib/queries/use-orchestrators';
import { IconButton } from '../../../ui/button/button';
import { Select } from '../../../ui/select/select';
import { HealthStrip } from './health-strip';
import { ThemeMenu } from './theme-menu';
import styles from './top-nav.module.css';

const ITEMS = [
  { href: '/desk', label: 'Desk' },
  { href: '/orchestrators', label: 'Overview' },
  { href: '/memory', label: 'Memory' },
];

export function TopNav({ onHelp }: { onHelp: () => void }) {
  const [location, navigate] = useLocation();
  const { data: orchestrators } = useOrchestrators();
  const { data: open } = useOpenTasks();
  const board = location.startsWith('/o/') ? location.slice(3).toUpperCase() : '';

  const boards = useMemo(() => {
    const n = new Map<string, number>();
    for (const t of open?.tasks ?? []) if (t.type !== 'review') n.set(t.projectId, (n.get(t.projectId) ?? 0) + 1);
    return (orchestrators ?? []).filter(o => !o.archivedAt)
      .map(o => ({ prefix: o.prefix, name: o.name, n: n.get(o._id) ?? 0 }))
      .toSorted((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  }, [orchestrators, open]);

  return (
    <header className={styles.bar}>
      <Link href="/" className={styles.brand} aria-label="Darbar home">
        <span className={styles.mark} aria-hidden="true"><CrownSimple weight="fill" /></span>
        <span className={styles.word}>Darbar</span>
      </Link>
      <nav className={styles.nav} aria-label="Primary">
        {ITEMS.map(i => {
          const active = location === i.href;
          return <Link key={i.href} href={i.href} className={styles.item} data-active={active || undefined} aria-current={active ? 'page' : undefined}>{i.label}</Link>;
        })}
        {board ? <span className={styles.item} data-active aria-current="page">{board}</span> : null}
      </nav>
      <div className={styles.right}>
        <HealthStrip />
        <Select scale="sm" className={styles.boards} value={board} onChange={e => e.target.value && navigate(`/o/${e.target.value}`)} aria-label="Open a board">
          <option value="">Boards</option>
          {boards.map(b => <option key={b.prefix} value={b.prefix}>{b.prefix} {b.name}{b.n ? ` (${b.n})` : ''}</option>)}
        </Select>
        <ThemeMenu />
        <IconButton label="Keyboard shortcuts" size={40} onClick={onHelp}><Question /></IconButton>
      </div>
    </header>
  );
}
