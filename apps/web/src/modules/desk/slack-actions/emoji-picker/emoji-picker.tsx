import { SearchField } from '@heroui/react';
import { Car, Clock, Flag, Hamburger, Heart, Lightbulb, Smiley, SoccerBall, Sparkle, PawPrint } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useSlackDirectory } from '../../../../lib/api/slack-directory';
import { safeHttps } from '../../../../lib/format/slack-text';
import { emoji as stdGlyph } from '../../sources/emoji';
import { CATEGORIES, loadEmoji, recentNames, rememberName, type StdEmoji } from './emoji-data';
import styles from './emoji-picker.module.css';

type Cell = { key: string; name: string; glyph: string | null; url: string | null };
type Section = { key: string; label: string; cells: Cell[] };

const COLS = 9;
const ICON = { recent: Clock, custom: Sparkle, people: Smiley, nature: PawPrint, food: Hamburger, activity: SoccerBall, travel: Car, objects: Lightbulb, symbols: Heart, flags: Flag } as const;

// Slack's emoji picker: search, Frequently used, Custom, then the standard categories; arrows move, Enter picks
export function EmojiPicker({ onPick, label }: { onPick: (name: string) => void; label: string }) {
  const { directory } = useSlackDirectory();
  const [std, setStd] = useState<StdEmoji[] | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [hover, setHover] = useState<Cell | null>(null);
  const [tab, setTab] = useState('recent');
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { let live = true; void loadEmoji().then(list => { if (live) setStd(list); }); return () => { live = false; }; }, []);
  useEffect(() => { requestAnimationFrame(() => input.current?.focus()); }, []);

  const custom = directory?.emoji ?? null;
  const sections = useMemo<Section[]>(() => {
    const byName = new Map<string, Cell>();
    for (const e of std ?? []) { const c: Cell = { key: 's' + e.name, name: e.name, glyph: e.glyph, url: null }; for (const n of e.names) byName.set(n, c); }
    const customCells = (custom ?? []).map(e => ({ key: 'c' + e.name, name: e.name, url: safeHttps(e.url), glyph: e.url ? null : stdGlyph(e.aliasOf ?? '') }));
    for (const c of customCells) byName.set(c.name, c);
    const q = query.trim().toLowerCase().replace(/^:|:$/g, '');
    if (q) {
      // Slack's order: exact name, name prefix, name contains, then label or tag; custom and standard mixed
      const score = (names: string[], extra: string[]) =>
        names.some(n => n === q) ? 0 : names.some(n => n.startsWith(q)) ? 1 : names.some(n => n.includes(q)) ? 2 : extra.some(t => t.startsWith(q) || t.includes(' ' + q)) ? 3 : 9;
      const hits = [
        ...customCells.map((c, i) => ({ c, s: score([c.name], []), len: c.name.length, i: i + 100_000 })),
        ...(std ?? []).map((e, i) => ({ c: byName.get(e.name)!, s: score(e.names, [e.label.toLowerCase(), ...e.tags]), len: Math.min(...e.names.filter(n => n.includes(q)).map(n => n.length), 99), i })),
      ].filter(h => h.s < 9).sort((a, b) => a.s - b.s || a.len - b.len || a.i - b.i).map(h => h.c);
      return [{ key: 'search', label: 'Search results', cells: hits }];
    }
    const recent = recentNames().map(n => byName.get(n) ?? (stdGlyph(n) ? { key: 'r' + n, name: n, glyph: stdGlyph(n), url: null } : null)).filter((c): c is Cell => !!c);
    return [
      ...(recent.length ? [{ key: 'recent', label: 'Frequently used', cells: recent.map(c => ({ ...c, key: 'r' + c.key })) }] : []),
      ...(customCells.length ? [{ key: 'custom', label: 'Custom', cells: customCells }] : []),
      ...CATEGORIES.map(cat => ({ key: cat.key, label: cat.label, cells: (std ?? []).filter(e => (cat.groups as readonly number[]).includes(e.group)).map(e => byName.get(e.name)!) })),
    ].filter(s => s.cells.length);
  }, [std, custom, query]);

  const flat = useMemo(() => sections.flatMap(s => s.cells), [sections]);
  const current = flat[Math.min(active, flat.length - 1)] ?? null;
  const shown = hover ?? current;

  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => {
    const id = current ? `emoji-${current.key}` : null;
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  function pick(c: Cell) { rememberName(c.name); onPick(c.name); }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const move = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? COLS : e.key === 'ArrowUp' ? -COLS : 0;
    if (move) { e.preventDefault(); setHover(null); setActive(i => Math.max(0, Math.min(flat.length - 1, i + move))); return; }
    if (e.key === 'Enter' && current) { e.preventDefault(); pick(current); }
  }

  function jump(key: string) {
    setTab(key);
    document.getElementById(`emoji-section-${key}`)?.scrollIntoView({ block: 'start' });
  }

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    let at = sections[0]?.key ?? 'recent';
    for (const s of sections) {
      const head = document.getElementById(`emoji-section-${s.key}`);
      if (head && head.offsetTop - el.offsetTop <= el.scrollTop + 8) at = s.key;
    }
    setTab(at);
  }

  return (
    <div className={styles.picker} aria-label={label}>
      <SearchField aria-label="Search all emoji" value={query} onChange={setQuery} className={styles.search} autoFocus>
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input ref={input} placeholder="Search all emoji" onKeyDown={onKeyDown} data-keys-own=""
            role="combobox" aria-controls="emoji-grid" aria-activedescendant={current ? `emoji-${current.key}` : undefined} />
        </SearchField.Group>
      </SearchField>
      {/* the strip keeps its grid row while searching so the preview stays at the bottom */}
      <div className={styles.tabs} role="tablist" aria-label="Emoji categories">
        {!query ? sections.map(s => {
            const Icon = ICON[s.key as keyof typeof ICON] ?? Smiley;
            return (
              <button key={s.key} type="button" role="tab" aria-selected={tab === s.key} aria-label={s.label} title="" className={styles.tab} data-on={tab === s.key || undefined}
                onMouseDown={e => e.preventDefault()} onClick={() => jump(s.key)}><Icon weight={tab === s.key ? 'fill' : 'regular'} /></button>
            );
          }) : null}
      </div>
      <div className={styles.scroll} ref={scroller} onScroll={onScroll} id="emoji-grid" role="listbox" aria-label="Emoji">
        {!std ? <p className={styles.note}>Loading emoji…</p> : null}
        {std && !flat.length ? <p className={styles.note}>No emoji match “{query}”.</p> : null}
        {sections.map(s => (
          <section key={s.key} className={styles.section}>
            <h4 id={`emoji-section-${s.key}`} className={styles.head}>{s.label}</h4>
            <div className={styles.grid}>
              {s.cells.map(c => (
                <button key={c.key} id={`emoji-${c.key}`} type="button" role="option" tabIndex={-1} aria-selected={current?.key === c.key} aria-label={`:${c.name}:`}
                  className={styles.cell} data-active={current?.key === c.key || undefined}
                  onMouseDown={e => e.preventDefault()} onMouseEnter={() => setHover(c)} onMouseLeave={() => setHover(null)} onClick={() => pick(c)}>
                  {c.url ? <img src={c.url} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span>{c.glyph}</span>}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
      <div className={styles.preview} aria-live="polite">
        {shown ? <>{shown.url ? <img src={shown.url} alt="" referrerPolicy="no-referrer" /> : <span className={styles.big}>{shown.glyph}</span>}<b>:{shown.name}:</b></> : <span className={styles.note}>Pick an emoji</span>}
      </div>
    </div>
  );
}
