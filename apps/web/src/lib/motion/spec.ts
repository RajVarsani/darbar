import type { Transition } from 'motion/react';

// The one motion spec. Durations and the ease mirror --duration-fast/--duration-base/--ease-out
// in tokens/primitive/scale.css, which the HeroUI skin's CSS exit fades read.
// Opacity, translate and layout only: nothing here scales.
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const DURATION = { fast: 0.12, base: 0.2, slow: 0.28 } as const;

export const T = {
  fade: { duration: DURATION.fast, ease: EASE_OUT },
  enter: { duration: DURATION.base, ease: EASE_OUT },
  exit: { duration: DURATION.fast, ease: EASE_OUT },
  route: { duration: DURATION.base, ease: EASE_OUT },
  // highlights and pills that glide between rows or options (layoutId)
  glide: { type: 'spring', stiffness: 560, damping: 46, mass: 0.8 },
  // list reorder and cards moving between columns (layout)
  layout: { type: 'spring', stiffness: 420, damping: 40, mass: 0.9 },
  // side panels
  panel: { type: 'spring', stiffness: 380, damping: 38, mass: 0.9 },
} satisfies Record<string, Transition>;

// spring for stat numbers ticking to a new value
export const NUMBER_SPRING = { stiffness: 210, damping: 30, mass: 0.7 } as const;

type Preset = { initial: { opacity: number; x?: number; y?: number }; animate: { opacity: number; x?: number; y?: number }; exit: { opacity: number; x?: number; y?: number; transition: Transition }; transition: Transition };

// enter from below (positive y) or above (negative y); leave by fading, so reduced motion never jumps
export const rise = (y = 8): Preset => ({
  initial: { opacity: 0, y },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, transition: T.exit },
  transition: T.enter,
});

// enter from the side, for panels
export const slide = (x = 24): Preset => ({
  initial: { opacity: 0, x },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x, transition: T.exit },
  transition: T.panel,
});

export const fade: Preset = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, transition: T.exit },
  transition: T.fade,
};

// list rows: fade in, slide out to the left, glide when the order changes
export const row: Preset = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, x: -12, transition: T.exit },
  transition: { ...T.enter, layout: T.layout },
};

// kanban cards: fade in, glide to a new column or position
export const card: Preset = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, transition: T.exit },
  transition: { ...T.fade, layout: T.layout },
};

// AI rewrites (DAR-530): the old text blurs out while the new one settles in, about 1.2s; opacity and blur only
export const rewrite = {
  initial: { opacity: 0, filter: 'blur(6px)' },
  animate: { opacity: 1, filter: 'blur(0px)', transition: { duration: 1.2, ease: EASE_OUT } },
  exit: { opacity: 0, filter: 'blur(6px)', transition: { duration: 0.6, ease: EASE_OUT } },
} as const;
