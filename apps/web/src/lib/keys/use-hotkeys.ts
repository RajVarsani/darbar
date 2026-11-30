import { useEffect, useRef } from 'react';

export type Hotkeys = Record<string, (e: KeyboardEvent) => void>;

const control = (el: EventTarget | null) => el instanceof HTMLElement && !!el.closest('button, a[href], summary, [role="radio"], [role="tab"]');
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

// keys: 'j', 'shift+?', 'escape', or two-step sequences like 'g d'. Latest map read through a ref.
export function useHotkeys(map: Hotkeys, enabled = true) {
  const ref = useRef(map);
  ref.current = map;
  const on = useRef(enabled);
  on.current = enabled;

  useEffect(() => {
    let lead: string | null = null;
    let leadAt = 0;
    const handle = (e: KeyboardEvent) => {
      if (!on.current || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (typing(e.target) && key !== 'escape') return;
      if ((key === 'enter' || key === ' ') && control(e.target)) return;
      if (document.querySelector('dialog[open]') && key !== '?') return;
      const name = (e.shiftKey && key.length === 1 && !/[a-z0-9]/.test(key) ? '' : e.shiftKey ? 'shift+' : '') + key;
      const keys = ref.current;
      if (lead && Date.now() - leadAt < 900) {
        const seq = keys[`${lead} ${name}`];
        lead = null;
        if (seq) { e.preventDefault(); seq(e); return; }
      }
      if (Object.keys(keys).some(k => k.startsWith(name + ' '))) {
        lead = name;
        leadAt = Date.now();
        e.preventDefault();
        return;
      }
      const fn = keys[name];
      if (fn) { e.preventDefault(); fn(e); }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, []);
}
