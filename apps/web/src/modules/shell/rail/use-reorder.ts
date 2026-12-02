import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';

const TYPE = 'text/x-orchestrator';
type Held = { prefix: string; mode: 'pointer' | 'keys' };

const move = (list: string[], from: number, to: number) => {
  const next = list.filter((_, i) => i !== from);
  next.splice(to, 0, list[from]!);
  return next;
};
// a draft survives a refresh mid-drag: gone prefixes drop out, new ones join at the end
const merge = (draft: string[], live: string[]) => [...draft.filter(p => live.includes(p)), ...live.filter(p => !draft.includes(p))];
const same = (a: string[], b: string[]) => a.length === b.length && a.every((p, i) => p === b[i]);

// DAR-549: reorder a list of prefixes by native drag or by keyboard (Space grabs, arrows move, Space/Enter drops, Escape cancels).
// The list previews the new order live; commit gets the full order only when it changed.
export function useReorder(live: string[], commit: (order: string[]) => void) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const [said, setSaid] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const dropped = useRef(false);
  const heldRef = useRef(held);
  heldRef.current = held;
  const order = draft ? merge(draft, live) : live;
  const orderRef = useRef(order);
  orderRef.current = order;
  const n = order.length;

  const end = (save: boolean) => {
    const final = orderRef.current;
    const h = heldRef.current;
    setDraft(null);
    setHeld(null);
    if (!h) return;
    if (save && !same(final, live)) commit(final);
    setSaid(save ? `${h.prefix} dropped, ${final.indexOf(h.prefix) + 1} of ${final.length}` : 'Reorder cancelled');
  };

  // the grabbed row keeps keyboard focus while React moves its node
  useLayoutEffect(() => {
    if (held?.mode !== 'keys') return;
    const a = list.current?.querySelector<HTMLElement>(`[data-prefix="${held.prefix}"] a`);
    if (a && document.activeElement !== a) a.focus();
  }, [draft, held]);

  const row = (prefix: string) => ({
    'data-prefix': prefix,
    'data-held': held?.prefix === prefix ? held.mode : undefined,
    'data-keys-own': held?.prefix === prefix ? '' : undefined,
    onDragStart: (e: DragEvent<HTMLLIElement>) => {
      e.dataTransfer.setData(TYPE, prefix);
      e.dataTransfer.effectAllowed = 'move';
      const r = e.currentTarget.getBoundingClientRect();
      e.dataTransfer.setDragImage(e.currentTarget, e.clientX - r.left, e.clientY - r.top);
      dropped.current = false;
      const start = order;
      // after the browser snapshots the drag image, so the image is the row and not its placeholder
      setTimeout(() => { setDraft(start); setHeld({ prefix, mode: 'pointer' }); }, 0);
    },
    onDragOver: (e: DragEvent<HTMLLIElement>) => {
      const h = heldRef.current;
      if (!h || h.mode !== 'pointer' || h.prefix === prefix) return;
      const from = order.indexOf(h.prefix), to = order.indexOf(prefix);
      const r = e.currentTarget.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      // cross the target's midpoint first, so a row sliding away under the pointer never swaps back
      if ((to > from && e.clientY < mid) || (to < from && e.clientY > mid)) return;
      setDraft(move(order, from, to));
    },
    onDragEnd: () => { if (!dropped.current) end(false); },
    onKeyDownCapture: (e: KeyboardEvent<HTMLLIElement>) => {
      const h = heldRef.current;
      const k = e.key;
      if (!h) {
        if (k !== ' ' || e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault(); e.stopPropagation();
        setDraft(order);
        setHeld({ prefix, mode: 'keys' });
        setSaid(`${prefix} grabbed, ${order.indexOf(prefix) + 1} of ${n}`);
        return;
      }
      if (h.prefix !== prefix || h.mode !== 'keys') return;
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        e.preventDefault(); e.stopPropagation();
        const from = order.indexOf(prefix);
        const to = Math.min(n - 1, Math.max(0, from + (k === 'ArrowUp' ? -1 : 1)));
        if (to === from) return;
        setDraft(move(order, from, to));
        setSaid(`${prefix}, ${to + 1} of ${n}`);
      } else if (k === ' ' || k === 'Enter' || k === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        end(k !== 'Escape');
      }
    },
    onBlur: () => {
      if (heldRef.current?.mode !== 'keys') return;
      // a node move blurs for a moment; only a real exit from the list cancels
      requestAnimationFrame(() => { if (heldRef.current?.mode === 'keys' && !list.current?.contains(document.activeElement)) end(false); });
    },
  });

  const listProps = {
    ref: list,
    'data-reordering': held ? '' : undefined,
    onDragOver: (e: DragEvent<HTMLUListElement>) => {
      if (!e.dataTransfer.types.includes(TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    },
    onDrop: (e: DragEvent<HTMLUListElement>) => {
      if (!e.dataTransfer.types.includes(TYPE)) return;
      e.preventDefault();
      dropped.current = true;
      end(true);
    },
  };

  return { order, row, listProps, said };
}
