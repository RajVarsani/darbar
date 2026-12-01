import { useEffect, useRef } from 'react';

const claim = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); };

export type Hotkeys = Record<string, (e: KeyboardEvent) => void>;

const control = (el: EventTarget | null) => el instanceof HTMLElement && !!el.closest('button, a[href], [role="button"], [role="radio"], [role="tab"]');
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
// HeroUI overlays: select/autocomplete/popover surfaces and modal backdrops own the keyboard while open
const OVERLAY = '[data-slot$="-popover"], [data-slot="popover-dialog"], [data-slot$="-backdrop"]';
const inOverlay = (el: EventTarget | null) => el instanceof Element && !!el.closest(OVERLAY);
const overlayOpen = () => !!document.querySelector(OVERLAY);

// sequence state is shared by every listener: the second key of 'g o' belongs to the sequence,
// so no page's single-key 'o' fires on it
let lead: string | null = null;
let leadAt = 0;
const SEQ_MS = 900;
const seqLead = new WeakMap<KeyboardEvent, string>();
const startedLead = new WeakSet<KeyboardEvent>();

// keys: 'j', 'shift+?', 'escape', or two-step sequences like 'g d'. Latest map read through a ref.
export function useHotkeys(map: Hotkeys, enabled = true) {
  const ref = useRef(map);
  ref.current = map;
  const on = useRef(enabled);
  on.current = enabled;

  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (!on.current || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (typing(e.target) && key !== 'escape') return;
      // a field that owns Esc (an open picker, a composer) handles it itself
      if (key === 'escape' && e.target instanceof Element && e.target.closest('[data-keys-own]')) return;
      if ((key === 'enter' || key === ' ' || key.startsWith('arrow')) && control(e.target)) return;
      if ((overlayOpen() || inOverlay(e.target)) && key !== '?') return;
      const name = (e.shiftKey && key.length === 1 && !/[a-z0-9]/.test(key) ? '' : e.shiftKey ? 'shift+' : '') + key;
      const keys = ref.current;
      if (!seqLead.has(e) && !startedLead.has(e) && lead && Date.now() - leadAt < SEQ_MS) { seqLead.set(e, lead); lead = null; }
      const first = seqLead.get(e);
      if (first) {
        const seq = keys[`${first} ${name}`];
        if (seq) { claim(e); seq(e); }
        return;
      }
      if (startedLead.has(e)) return;
      if (Object.keys(keys).some(k => k.startsWith(name + ' '))) {
        lead = name;
        leadAt = Date.now();
        startedLead.add(e);
        claim(e);
        return;
      }
      const fn = keys[name];
      if (fn) { claim(e); fn(e); }
    };
    // capture phase: app shortcuts win over React Aria handlers on whatever control has focus
    window.addEventListener('keydown', handle, true);
    return () => window.removeEventListener('keydown', handle, true);
  }, []);
}
