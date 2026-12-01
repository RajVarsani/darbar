import { MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';
import { RouterProvider } from 'react-aria-components';
import { SWRConfig } from 'swr';
import { Router, useLocation, useRouter } from 'wouter';
import { fetcher } from '../lib/api/fetcher';
import { T } from '../lib/motion/spec';
import { Shell } from '../modules/shell/shell';
import { ToastHost } from '../modules/shell/toast/toast-host';
import { Routes } from './routes';

// HeroUI links navigate through wouter instead of a full page load
function AriaRouter({ children }: { children: ReactNode }) {
  const [, navigate] = useLocation();
  const { base } = useRouter();
  return <RouterProvider navigate={to => navigate(to)} useHref={to => (to.startsWith('/') ? base + to : to)}>{children}</RouterProvider>;
}

export function App() {
  return (
    <SWRConfig value={{ fetcher, revalidateOnFocus: true, dedupingInterval: 2000 }}>
      <MotionConfig reducedMotion="user" transition={T.enter}>
        <Router base="/app">
          <AriaRouter>
            <ToastHost />
            <Shell><Routes /></Shell>
          </AriaRouter>
        </Router>
      </MotionConfig>
    </SWRConfig>
  );
}
