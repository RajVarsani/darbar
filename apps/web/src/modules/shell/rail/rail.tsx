import { Link as HeroLink, toast } from '@heroui/react';
import { SidebarSimple, Tray } from '@phosphor-icons/react';
import { motion, useReducedMotion } from 'motion/react';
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
import { Tip } from '../../../ui/tooltip/tip';
import { OpenBreakdown, OpenPips, Pips, openSaid } from './open-pips';
import { useReorder } from './use-reorder';
import styles from './rail.module.css';

const LAYOUT = { layout: T.layout };
const WIDTH = { open: 248, thin: 60 };
const INSTANT = { duration: 0 };
const save = (order: string[]) => { saveOrchestratorOrder(order).catch(e => toast(errorText(e), { timeout: 4000, indicator: null })); };
// long codes tighten their tracking, then their size, so the thin rail never truncates one
const fit = (code: string) => (code.length > 6 ? 'tight' : code.length > 5 ? 'snug' : undefined);

// the only navigation: Desk, then one row per orchestrator, name and code over one pip per open ticket (DAR-554).
// Collapsed, it stays as a thin rail of codes and mini pips; the frame animates its width and the content
// switches at once at its final width, so nothing reflows mid-animation.
// Rows reorder by drag or Space + arrows (DAR-549); the order is Raj's, saved as rank.
export function Rail({ mine, collapsed = false, onNavigate }: { mine: number; collapsed?: boolean; onNavigate?: () => void }) {
  const [location] = useLocation();
  const reduce = useReducedMotion();
  const lines = useAgentLines();
  const byPrefix = new Map(lines.map(l => [l.o.prefix, l]));
  const { order, row, listProps, said } = useReorder(lines.map(l => l.o.prefix), save);
  const onDesk = location === '/court' || location === '/' || location === '/desk';
  const width = collapsed ? WIDTH.thin : WIDTH.open;
  const court = (
    <HeroLink href="/court" className={styles.item} data-active={onDesk || undefined} aria-current={onDesk ? 'page' : undefined} aria-label={collapsed ? 'Court' : undefined} onPress={onNavigate}>
      {onDesk ? <Glide id="rail-active" tone="row" /> : null}
      {collapsed ? <Tray className={styles.icon} aria-hidden="true" /> : <span className={styles.label}>Court</span>}
      <span className={styles.count}><CountBadge n={mine} label="need you" /></span>
    </HeroLink>
  );
  return (
    <motion.div className={styles.frame} initial={false} animate={{ width }} transition={reduce ? INSTANT : T.panel}>
      <nav className={styles.rail} style={{ width }} data-collapsed={collapsed || undefined} aria-label="Workspace">
        <div className={styles.top}>
          <HeroLink href="/court" className={styles.brand} aria-label="Darbar Court" onPress={onNavigate}>
            <DarbarMark size={26} />
          </HeroLink>
          <IconButton label={collapsed ? 'Show sidebar' : 'Hide sidebar'} size={32} onPress={() => setRailHidden(!collapsed)}><SidebarSimple /></IconButton>
        </div>
        {collapsed ? <Tip content="Court" placement="right">{court}</Tip> : court}
        {collapsed ? <span className={styles.rule} /> : <p className={styles.group}>Orchestrators</p>}
        <ul className={styles.list} {...listProps}>
          {order.map(prefix => {
            const { o, asks } = byPrefix.get(prefix)!;
            const href = `/o/${o.prefix}`;
            const active = location.toUpperCase() === href.toUpperCase();
            const ask = asks ? <span className={styles.ask} role="img" aria-label={`${asks} open ask${asks > 1 ? 's' : ''}`} /> : null;
            const link = collapsed ? (
              <HeroLink href={href} className={styles.item} data-active={active || undefined} aria-current={active ? 'page' : undefined} aria-label={[o.name, openSaid(o.counts.open)].filter(Boolean).join(', ')} onPress={onNavigate}>
                {active ? <Glide id="rail-active" tone="row" /> : null}
                <span className={styles.code} data-fit={fit(o.prefix)}>{o.prefix}</span>
                <Pips counts={o.counts.open} max={6} fold={4} mini className={styles.mini} />
                {ask}
              </HeroLink>
            ) : (
              <HeroLink href={href} className={styles.item} data-active={active || undefined} aria-current={active ? 'page' : undefined} onPress={onNavigate}>
                {active ? <Glide id="rail-active" tone="row" /> : null}
                <span className={styles.agent}>
                  <span className={styles.name}>{o.name}</span>
                  <span className={styles.code}>{o.prefix}</span>
                  <OpenPips counts={o.counts.open} className={styles.pips} />
                </span>
                {ask}
              </HeroLink>
            );
            return (
              <li key={o._id} className={styles.slot} {...row(prefix)}>
                <motion.div layout="position" transition={LAYOUT} className={styles.move}>
                  {collapsed ? <Tip content={<OpenBreakdown counts={o.counts.open} name={o.name} />} placement="right">{link}</Tip> : link}
                </motion.div>
              </li>
            );
          })}
        </ul>
        <p className="visually-hidden" role="status" aria-live="assertive">{said}</p>
      </nav>
    </motion.div>
  );
}
