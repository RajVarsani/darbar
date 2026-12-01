import { motion, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { useEffect } from 'react';
import { NUMBER_SPRING } from '../../lib/motion/spec';

// a count that springs to its new value; jumps when the user prefers reduced motion
export function AnimatedNumber({ value, className }: { value: number; className?: string }) {
  const reduce = useReducedMotion();
  const spring = useSpring(value, NUMBER_SPRING);
  const text = useTransform(spring, v => String(Math.round(v)));
  useEffect(() => {
    if (reduce) spring.jump(value);
    else spring.set(value);
  }, [value, reduce, spring]);
  return <motion.span className={className} aria-label={String(value)}>{text}</motion.span>;
}
