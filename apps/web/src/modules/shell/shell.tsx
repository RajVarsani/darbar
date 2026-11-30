import { useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { useHotkeys } from '../../lib/keys/use-hotkeys';
import { TopNav } from './top-nav/top-nav';
import { ShortcutsSheet } from './shortcuts/shortcuts-sheet';
import styles from './shell.module.css';

export function Shell({ children }: { children: ReactNode }) {
  const [, navigate] = useLocation();
  const [help, setHelp] = useState(false);
  useHotkeys({
    'g d': () => navigate('/desk'),
    'g o': () => navigate('/orchestrators'),
    'g m': () => navigate('/memory'),
    '?': () => setHelp(v => !v),
  });
  return (
    <div className={styles.shell}>
      <a className={styles.skip} href="#main">Skip to content</a>
      <TopNav onHelp={() => setHelp(true)} />
      <main id="main" tabIndex={-1} className={styles.main}>{children}</main>
      {help ? <ShortcutsSheet onClose={() => setHelp(false)} /> : null}
    </div>
  );
}
