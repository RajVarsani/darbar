import { lazy, Suspense } from 'react';
import { SWRConfig } from 'swr';
import { Redirect, Route, Router, Switch } from 'wouter';
import { fetcher } from '../lib/api/fetcher';
import { Shell } from '../modules/shell/shell';
import { DeskPage } from '../modules/desk/desk-page';
import { SkeletonRows } from '../ui/skeleton/skeleton';

const ConsolePage = lazy(() => import('../modules/console/console-page').then(m => ({ default: m.ConsolePage })));
const BoardPage = lazy(() => import('../modules/board/board-page').then(m => ({ default: m.BoardPage })));
const MemoryPage = lazy(() => import('../modules/memory/memory-page').then(m => ({ default: m.MemoryPage })));

export function App() {
  return (
    <SWRConfig value={{ fetcher, revalidateOnFocus: true, dedupingInterval: 2000 }}>
      <Router base="/app">
        <Shell>
          <Suspense fallback={<SkeletonRows rows={8} />}>
          <Switch>
            <Route path="/desk" component={DeskPage} />
            <Route path="/"><Redirect to={`/desk${location.search}`} replace /></Route>
            <Route path="/inbox"><Redirect to={`/desk${location.search}`} replace /></Route>
            <Route path="/orchestrators" component={ConsolePage} />
            <Route path="/o/:prefix" component={BoardPage} />
            <Route path="/memory" component={MemoryPage} />
            <Route><Redirect to="/desk" replace /></Route>
          </Switch>
          </Suspense>
        </Shell>
      </Router>
    </SWRConfig>
  );
}
