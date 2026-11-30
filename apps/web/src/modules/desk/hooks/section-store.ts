import { useSyncExternalStore } from 'react';
import type { ItemState } from '../../../lib/api/types';

// shared by the sidebar section list and the inbox page
const STATES: ItemState[] = ['needs_you', 'needs_routing', 'with_orchestrator', 'waiting', 'done'];
const fromUrl = new URLSearchParams(location.search).get('section') as ItemState | null;
let section: ItemState = fromUrl && STATES.includes(fromUrl) ? fromUrl : 'needs_you';
const listeners = new Set<() => void>();

export function setSection(next: ItemState) {
  section = next;
  listeners.forEach(l => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useSection = () => useSyncExternalStore(subscribe, () => section);
