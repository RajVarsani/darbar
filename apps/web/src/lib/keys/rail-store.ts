import { useSyncExternalStore } from 'react';

// rail visibility is a per-viewer convenience, so it lives in localStorage
const KEY = 'darbar.rail';
let hidden = (() => { try { return localStorage.getItem(KEY) === 'hidden'; } catch { return false; } })();
const listeners = new Set<() => void>();

export function setRailHidden(next: boolean) {
  hidden = next;
  try { localStorage.setItem(KEY, next ? 'hidden' : 'shown'); } catch { /* storage blocked */ }
  listeners.forEach(l => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useRailHidden = () => useSyncExternalStore(subscribe, () => hidden);
