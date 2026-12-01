import { useSyncExternalStore } from 'react';

export type PaletteScope = 'all' | 'orchestrators';
let state: { open: boolean; scope: PaletteScope } = { open: false, scope: 'all' };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

export function openPalette(scope: PaletteScope = 'all') { state = { open: true, scope }; emit(); }
export function closePalette() { state = { ...state, open: false }; emit(); }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const usePalette = () => useSyncExternalStore(subscribe, () => state);
