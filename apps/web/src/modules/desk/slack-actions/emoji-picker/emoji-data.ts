// the full standard emoji set with Slack's shortcodes (emojibase compact + iamcal), loaded only when a picker opens
export type StdEmoji = { name: string; names: string[]; glyph: string; label: string; tags: string[]; group: number; order: number };

let loading: Promise<StdEmoji[]> | null = null;

export function loadEmoji(): Promise<StdEmoji[]> {
  loading ??= Promise.all([
    import('emojibase-data/en/compact.json'),
    import('emojibase-data/en/shortcodes/iamcal.json'),
  ]).then(([compact, codes]) => {
    const list = (compact.default ?? compact) as unknown as { hexcode: string; unicode: string; label: string; tags?: string[]; group?: number; order?: number }[];
    const map = (codes.default ?? codes) as unknown as Record<string, string | string[]>;
    const out: StdEmoji[] = [];
    for (const e of list) {
      const code = map[e.hexcode];
      if (!code || e.group === undefined || e.group === 2) continue; // skin-tone components and unnamed entries are not pickable in Slack
      const names = Array.isArray(code) ? code : [code];
      out.push({ name: names[0]!, names, glyph: e.unicode, label: e.label, tags: e.tags ?? [], group: e.group, order: e.order ?? 0 });
    }
    return out.sort((a, b) => a.order - b.order);
  });
  return loading;
}

// Slack's category tabs over emojibase's groups
export const CATEGORIES = [
  { key: 'people', label: 'Smileys & People', groups: [0, 1] },
  { key: 'nature', label: 'Animals & Nature', groups: [3] },
  { key: 'food', label: 'Food & Drink', groups: [4] },
  { key: 'activity', label: 'Activity', groups: [6] },
  { key: 'travel', label: 'Travel & Places', groups: [5] },
  { key: 'objects', label: 'Objects', groups: [7] },
  { key: 'symbols', label: 'Symbols', groups: [8] },
  { key: 'flags', label: 'Flags', groups: [9] },
] as const;

const KEY = 'darbar.recentReactions';
// "Frequently used" is this browser's own history: newest first, a per-viewer convenience
export function recentNames(): string[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 27) : []; } catch { return []; }
}
export function rememberName(name: string) {
  try { localStorage.setItem(KEY, JSON.stringify([name, ...recentNames().filter(n => n !== name)].slice(0, 27))); } catch { /* storage blocked */ }
}
