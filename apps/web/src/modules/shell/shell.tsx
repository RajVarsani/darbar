import { SidebarSimple } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { useHotkeys } from '../../lib/keys/use-hotkeys';
import { useRailHidden } from '../../lib/keys/rail-store';
import { usePhone } from '../../lib/keys/use-phone';
import { Pressable } from '../../ui/pressable/pressable';
import { slide } from '../../lib/motion/spec';
import { useInbox } from '../../lib/queries/use-inbox';
import { IconButton } from '../../ui/button/button';
import { viewOf } from '../desk/model/desk-model';
import { HealthLine } from './health/health-line';
import { Palette } from './palette/palette';
import { openPalette, usePalette } from './palette/palette-store';
import { Rail } from './rail/rail';
import { ShortcutsSheet } from './shortcuts/shortcuts-sheet';
import styles from './shell.module.css';

const RAIL = slide(-16);

export function Shell({ children }: { children: ReactNode }) {
  const [, navigate] = useLocation();
  const [help, setHelp] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const hidden = useRailHidden();
  const phone = usePhone();
  const palette = usePalette();
  const { data } = useInbox();
  const mine = useMemo(() => (data?.items ?? []).filter(i => viewOf(i) === 'mine').length + (data?.asks?.length ?? 0), [data]);

  useHotkeys({
    'g d': () => navigate('/court'),
    'g o': () => openPalette('orchestrators'),
    'g m': () => navigate('/memory'),
    '?': () => setHelp(v => !v),
  }, !palette.open);

  // ⌘K / ctrl+K opens the palette from anywhere, including inside a field
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); openPalette('all'); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // desktop always keeps the rail; hiding collapses it to the thin rail (DAR-554)
  const showRail = phone ? drawer : true;
  return (
    <div className={styles.shell} data-rail={showRail || undefined} data-drawer={drawer || undefined}>
      <a className={styles.skip} href="#main">Skip to content</a>
      <AnimatePresence initial={false}>
        {showRail ? (
          <motion.div key="rail" className={styles.railSlot} initial={RAIL.initial} animate={RAIL.animate} exit={RAIL.exit} transition={RAIL.transition}>
            <Rail mine={mine} collapsed={!phone && hidden} onNavigate={() => setDrawer(false)} />
          </motion.div>
        ) : null}
      </AnimatePresence>
      {phone && drawer ? <Pressable className={styles.scrim} aria-label="Close sidebar" onPress={() => setDrawer(false)}><span /></Pressable> : null}
      <div className={styles.column}>
        <HealthLine />
        {!showRail ? (
          <div className={styles.show}>
            <IconButton label="Show sidebar" size={32} onPress={() => setDrawer(true)}><SidebarSimple /></IconButton>
          </div>
        ) : null}
        <main id="main" tabIndex={-1} className={styles.main}>{children}</main>
      </div>
      <Palette />
      <ShortcutsSheet isOpen={help} onClose={() => setHelp(false)} />
    </div>
  );
}
