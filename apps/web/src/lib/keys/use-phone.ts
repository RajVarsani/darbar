import { useSyncExternalStore } from 'react';

// one pane at a time below this width
const query = matchMedia('(max-width: 760px)');
const subscribe = (l: () => void) => { query.addEventListener('change', l); return () => query.removeEventListener('change', l); };
export const usePhone = () => useSyncExternalStore(subscribe, () => query.matches);
