import { toast } from '@heroui/react';
import { useRef } from 'react';
import { Kbd } from '../../../ui/kbd/kbd';

type Undo = { id: string; token: string };

// one HeroUI toast at a time; the latest undo stays reachable from the toast button and from z
export function useDeskToast(onUndo: (u: Undo) => void) {
  const key = useRef<string | null>(null);
  const undo = useRef<Undo | null>(null);
  const run = useRef(onUndo);
  run.current = onUndo;

  function close() {
    if (key.current) toast.close(key.current);
    key.current = null;
  }
  function show(message: string, next?: Undo) {
    close();
    undo.current = next ?? null;
    const id = toast(message, {
      timeout: next ? 8000 : 4000,
      indicator: null,
      onClose: () => { if (key.current === id) { key.current = null; undo.current = null; } },
      ...(next ? { actionProps: { children: <>Undo <Kbd>Z</Kbd></>, onPress: () => takeUndo() } } : {}),
    });
    key.current = id;
  }
  function takeUndo() {
    const u = undo.current;
    if (!u) return;
    undo.current = null;
    close();
    run.current(u);
  }
  return { show, takeUndo };
}
