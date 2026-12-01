import { Link as HeroLink } from '@heroui/react';
import { SidebarSimple } from '@phosphor-icons/react';
import { useLocation } from 'wouter';
import { useAgentLines } from '../../../lib/work/agents';
import { setRailHidden } from '../../../lib/keys/rail-store';
import { CountBadge } from '../../../ui/badge/count-badge';
import { DarbarMark } from '../../../ui/brand/darbar-mark';
import { IconButton } from '../../../ui/button/button';
import { Glide } from '../../../ui/motion/glide';
import styles from './rail.module.css';

// the only navigation: Desk, then one line per orchestrator `PREFIX · now`, marked when it asks Raj something
export function Rail({ mine, onNavigate }: { mine: number; onNavigate?: () => void }) {
  const [location] = useLocation();
  const lines = useAgentLines();
  const onDesk = location === '/court' || location === '/' || location === '/desk';
  return (
    <nav className={styles.rail} aria-label="Workspace">
      <div className={styles.top}>
        <HeroLink href="/court" className={styles.brand} aria-label="Darbar Court" onPress={onNavigate}>
          <DarbarMark size={26} />
        </HeroLink>
        <IconButton label="Hide sidebar" size={32} onPress={() => setRailHidden(true)}><SidebarSimple /></IconButton>
      </div>
      <HeroLink href="/court" className={styles.item} data-active={onDesk || undefined} aria-current={onDesk ? 'page' : undefined} onPress={onNavigate}>
        {onDesk ? <Glide id="rail-active" tone="row" /> : null}
        <span className={styles.label}>Court</span>
        <CountBadge n={mine} label="need you" />
      </HeroLink>
      <p className={styles.group}>Orchestrators</p>
      <ul className={styles.list}>
        {lines.map(({ o, now, asks }) => {
          const href = `/o/${o.prefix}`;
          const active = location.toUpperCase() === href.toUpperCase();
          return (
            <li key={o._id}>
              <HeroLink href={href} className={styles.item} data-active={active || undefined} aria-current={active ? 'page' : undefined} onPress={onNavigate}>
                {active ? <Glide id="rail-active" tone="row" /> : null}
                <span className={styles.agent}>
                  <span className={styles.prefix}>{o.prefix}</span>
                  <span className={styles.now}>{now ?? o.name}</span>
                </span>
                {asks ? <span className={styles.ask} role="img" aria-label={`${asks} open ask${asks > 1 ? 's' : ''}`} /> : null}
              </HeroLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
