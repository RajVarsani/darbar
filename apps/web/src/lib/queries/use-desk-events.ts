import { useEffect, useSyncExternalStore } from 'react';
import { useSWRConfig } from 'swr';
import { INBOX_KEY } from './use-inbox';

// DAR-530: the server says when it starts and finishes rewriting an item's topic and summary after a merge,
// split, move or copy. Built before the server half: READY stays false until DAR-530's notes give the stream
// path and event shape; Vite dev can preview with localStorage darbar.deskEvents = 'preview'.
const READY = false;
export const DESK_STREAM = '/api/desk/stream';
type DeskEvent = { kind?: string; phase?: string; itemId?: string };
const preview = () => { if (!import.meta.env.DEV) return false; try { return localStorage.getItem('darbar.deskEvents') === 'preview'; } catch { return false; } };

const busy = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
const bump = () => { version += 1; listeners.forEach(l => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

// is the AI rewriting this item right now
export const useRewriting = (id: string | null | undefined) =>
  useSyncExternalStore(subscribe, () => (id ? busy.has(id) : false));

// one stream for the Desk page; a finished rewrite refreshes the inbox so the new text arrives
export function useDeskEvents() {
  const { mutate } = useSWRConfig();
  useEffect(() => {
    if (!READY && !preview()) return;
    const stream = new EventSource(DESK_STREAM);
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    stream.onmessage = m => {
      let e: DeskEvent;
      try { e = JSON.parse(m.data); } catch { return; }
      if (e.kind !== 'item.summary' || typeof e.itemId !== 'string') return;
      const id = e.itemId;
      clearTimeout(timers.get(id));
      if (e.phase === 'started') {
        busy.add(id);
        // a lost "finished" never leaves the shimmer on forever
        timers.set(id, setTimeout(() => { busy.delete(id); bump(); }, 30_000));
        bump();
      } else if (e.phase === 'finished') {
        void Promise.resolve(mutate(INBOX_KEY)).finally(() => { busy.delete(id); bump(); });
      }
    };
    return () => { stream.close(); timers.forEach(t => clearTimeout(t)); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- mutate is stable
  return version;
}
