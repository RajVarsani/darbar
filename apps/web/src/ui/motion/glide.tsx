import { motion } from 'motion/react';
import { T } from '../../lib/motion/spec';
import styles from './glide.module.css';

type Tone = 'pill' | 'row' | 'ring' | 'line';

// the one moving highlight of a group: render it inside the active member and it glides there (layoutId).
// Position only: it slides to the new member and takes that member's size at once, never scaled.
export function Glide({ id, tone }: { id: string; tone: Tone }) {
  return <motion.span layoutId={id} layout="position" className={styles[tone]} transition={T.glide} style={STYLE[tone]} aria-hidden="true" />;
}

const STYLE: Record<Tone, React.CSSProperties> = {
  pill: { borderRadius: 999 },
  row: { borderRadius: 20 },
  ring: { borderRadius: 30 },
  line: { borderRadius: 2 },
};
