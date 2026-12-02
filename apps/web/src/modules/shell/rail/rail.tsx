import { Link as HeroLink, toast } from '@heroui/react';
import { SidebarSimple } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { useLocation } from 'wouter';
import { errorText } from '../../../lib/api/client';
import { T } from '../../../lib/motion/spec';
import { saveOrchestratorOrder } from '../../../lib/queries/use-orchestrators';
import { useAgentLines } from '../../../lib/work/agents';
import { setRailHidden } from '../../../lib/keys/rail-store';
import { CountBadge } from '../../../ui/badge/count-badge';
import { DarbarMark } from '../../../ui/brand/darbar-mark';
import { IconButton } from '../../../ui/button/button';
import { Glide } from '../../../ui/motion/glide';
import { AnimatedNumber } from '../../../ui/motion/animated-number';
import { OpenBar, openTotal } from './open-bar';
import { useReorder } from './use-reorder';
import styles from './rail.module.css';

const LAYOUT = { layout: T.layout };
const save = (order: string[]) => { saveOrchestratorOrder(order).catch(e => toast(errorText(e), { timeout: 4000, indicator: null })); };

// the only navigation: Desk, then one line per orchestrator `PREFIX · now · open`, marked when it asks Raj something,
// with its open tickets as a status bar underneath (DAR-550).
// Rows reorder by drag or Space + arrows (DAR-549); the order is Raj's, saved as rank.
export function Rail({ mine, onNavigate }: { mine: number; onNavigate?: () => void }) {
  const [location] = useLocation();
  const lines = useAgentLines();
  const byPrefix = new Map(lines.map(l => [l.o.prefix, l]));
  const { order, row, listProps, said } = useReorder(lines.map(l => l.o.prefix), save);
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
      <ul className={styles.list} {...listProps}>
        {order.map(prefix => {
          const { o, now, asks } = byPrefix.get(prefix)!;
          const href = `/o/${o.prefix}`;
          const active = location.toUpperCase() === href.toUpperCase();
          const total = openTotal(o.counts.open);
          return (
            <li key={o._id} className={styles.slot} {...row(prefix)}>
              <motion.div layout="position" transition={LAYOUT} className={styles.move}>
                <HeroLink href={href} className={styles.item} data-active={active || undefined} aria-current={active ? 'page' : undefined} onPress={onNavigate}>
                  {active ? <Glide id="rail-active" tone="row" /> : null}
                  <span className={styles.agent}>
                    <span className={styles.prefix}>{o.prefix}</span>
                    <span className={styles.now}>{now ?? o.name}</span>
                    {total ? <AnimatedNumber className={styles.total} value={total} /> : null}
                    <OpenBar counts={o.counts.open} className={styles.openBar} />
                  </span>
                  {asks ? <span className={styles.ask} role="img" aria-label={`${asks} open ask${asks > 1 ? 's' : ''}`} /> : null}
                </HeroLink>
              </motion.div>
            </li>
          );
        })}
      </ul>
      <p className="visually-hidden" role="status" aria-live="assertive">{said}</p>
    </nav>
  );
}
