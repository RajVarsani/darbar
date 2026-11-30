import { useSyncExternalStore } from 'react';

export const PALETTES = {
  'neutral-blue': 'Neutral blue',
  'ocean-zest': 'Ocean zest',
  'electric-bloom': 'Electric bloom',
  'sunset-pop': 'Sunset pop',
  'teal-and-coral': 'Teal and coral',
  'navy-teal-ochre': 'Navy teal ochre',
  'forest-and-terracotta': 'Forest and terracotta',
  'soft-teal': 'Soft teal',
  'pastel-teal': 'Pastel teal',
  'quiet-wash': 'Quiet wash',
  classic: 'Classic',
} as const;
export type Palette = keyof typeof PALETTES;
export type Mode = 'system' | 'light' | 'dark';
export const MODES: Mode[] = ['system', 'light', 'dark'];

const KEY_PALETTE = 'darbar.palette';
const KEY_MODE = 'darbar.theme';
const root = document.documentElement;
const system = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

function read<T extends string>(key: string, allowed: readonly string[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    if (v && allowed.includes(v)) return v as T;
  } catch { /* storage blocked */ }
  return fallback;
}
function save(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage blocked */ }
}

let state = {
  palette: read<Palette>(KEY_PALETTE, Object.keys(PALETTES), 'neutral-blue'),
  mode: read<Mode>(KEY_MODE, MODES, 'system'),
};

function apply() {
  root.dataset.palette = state.palette;
  root.dataset.theme = state.mode === 'system' ? (system.matches ? 'dark' : 'light') : state.mode;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.append(meta); }
  meta.content = getComputedStyle(root).getPropertyValue('--bg-canvas').trim();
}
apply();
system.addEventListener('change', () => { apply(); listeners.forEach(l => l()); });

export function setPalette(palette: Palette) {
  state = { ...state, palette };
  save(KEY_PALETTE, palette);
  apply();
  listeners.forEach(l => l());
}
export function setMode(mode: Mode) {
  state = { ...state, mode };
  save(KEY_MODE, mode);
  apply();
  listeners.forEach(l => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useTheme = () => useSyncExternalStore(subscribe, () => state);
