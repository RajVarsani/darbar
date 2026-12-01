import { AnimatePresence, motion } from 'motion/react';
import { lazy, Suspense } from 'react';
import { Redirect, Route, Switch, useLocation } from 'wouter';
import { rise } from '../lib/motion/spec';
import { DeskPage } from '../modules/desk/desk-page';
import { SkeletonRows } from '../ui/skeleton/skeleton';
import styles from './routes.module.css';

const OrchestratorPage = lazy(() => import('../modules/orchestrator/orchestrator-page').then(m => ({ default: m.OrchestratorPage })));
const MemoryPage = lazy(() => import('../modules/memory/memory-page').then(m => ({ default: m.MemoryPage })));

const PAGE = rise(6);
// one stage per surface; orchestrators key by prefix so switching agents transitions too
const stageKey = (path: string) => path.startsWith('/o/') ? path.split('/').slice(0, 3).join('/').toUpperCase() : path.startsWith('/memory') ? '/memory' : '/';

export function Routes() {
  const [location] = useLocation();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={stageKey(location)} className={styles.stage} initial={PAGE.initial} animate={PAGE.animate} exit={PAGE.exit} transition={PAGE.transition}>
        <Suspense fallback={<SkeletonRows rows={8} />}>
          <Switch location={location}>
            <Route path="/court" component={DeskPage} />
            {/* Court is the canonical name; the old Desk and inbox addresses keep working */}
            <Route path="/"><Redirect to={`/court${window.location.search}`} replace /></Route>
            <Route path="/desk"><Redirect to={`/court${window.location.search}`} replace /></Route>
            <Route path="/inbox"><Redirect to={`/court${window.location.search}`} replace /></Route>
            <Route path="/o/:prefix" component={OrchestratorPage} />
            <Route path="/memory" component={MemoryPage} />
            <Route><Redirect to="/court" replace /></Route>
          </Switch>
        </Suspense>
      </motion.div>
    </AnimatePresence>
  );
}
