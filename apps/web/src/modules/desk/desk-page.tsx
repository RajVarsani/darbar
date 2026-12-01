import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearch } from 'wouter';
import { errorText } from '../../lib/api/client';
import { useHotkeys } from '../../lib/keys/use-hotkeys';
import { useInbox } from '../../lib/queries/use-inbox';
import { useOpenTasks } from '../../lib/queries/use-orchestrators';
import { openT3, t3Deeplink } from '../../lib/format/t3-link';
import { EmptyState } from '../../ui/empty-state/empty-state';
import { SkeletonRows } from '../../ui/skeleton/skeleton';
import type { ComposerMode } from './composer/composer';
import { useDeskToast } from './hooks/use-desk-toast';
import { useItemActions } from './hooks/use-item-actions';
import { DeskList } from './list/desk-list';
import { VIEWS, useDeskModel, viewOf, type DeskView } from './model/desk-model';
import { AskPane } from './pane/ask-pane';
import { ItemPane, sourceHref } from './pane/item-pane';
import pane from './pane/pane.module.css';
import styles from './desk-page.module.css';

const RAJ = new Set(['Raj']);
const param = (k: string) => new URLSearchParams(location.search).get(k);
const initialView = (): DeskView => { const v = param('view') as DeskView | null; return v && VIEWS.includes(v) ? v : 'mine'; };
const openUrl = (href: string | null | undefined) => { if (href) window.open(href, '_blank', 'noopener,noreferrer'); };

export function DeskPage() {
  const { data, error, isLoading } = useInbox();
  const { data: open } = useOpenTasks();
  const actions = useItemActions();
  const search = useSearch();
  const [view, setView] = useState<DeskView>(initialView);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(() => param('item'));
  const [paneOpen, setPaneOpen] = useState(() => !!param('item'));
  const [mode, setMode] = useState<ComposerMode>(null);
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const seenItem = useRef(param('item'));
  const { rows, counts, names } = useDeskModel(data, view, query);
  const { show: showToast, takeUndo } = useDeskToast(u => void undo(u));

  const items = data?.items ?? [];
  const row = rows.find(r => r.id === selectedId);
  const linkedItem = !row && selectedId ? items.find(i => i.id === selectedId) : undefined;
  const item = row?.kind === 'item' ? row.item : linkedItem;
  const ask = row?.kind === 'ask' ? row.ask : undefined;
  const tasks = useMemo(() => new Map((open?.tasks ?? []).map(t => [t.shortId, t])), [open]);
  const task = item?.taskRef ? tasks.get(item.taskRef) : ask ? tasks.get(ask.taskRef) : undefined;

  // a link from the palette or another view (?item=) selects that item in its own view;
  // only a changed URL counts, so our own replaceState never fights the selection
  useEffect(() => {
    const id = new URLSearchParams(search).get('item');
    if (id === seenItem.current || !data) return;
    seenItem.current = id;
    if (!id || id === selectedId) return;
    const target = data.items.find(i => i.id === id);
    if (target) { setView(viewOf(target)); setSelectedId(id); setPaneOpen(true); }
  }, [search, data, selectedId]);

  // keep a selection inside the visible rows
  useEffect(() => {
    if (!data || linkedItem) return;
    if (!selectedId || !rows.some(r => r.id === selectedId)) setSelectedId(rows[0]?.id ?? null);
  }, [data, rows, selectedId, linkedItem]);

  useEffect(() => {
    const url = new URL(location.href);
    if (selectedId) url.searchParams.set('item', selectedId); else url.searchParams.delete('item');
    if (view === 'mine') url.searchParams.delete('view'); else url.searchParams.set('view', view);
    history.replaceState(history.state, '', url);
  }, [selectedId, view]);

  useEffect(() => { setMode(null); }, [selectedId]);

  function select(id: string) { setSelectedId(id); setPaneOpen(true); }
  function move(delta: number) {
    if (!rows.length) return;
    const at = rows.findIndex(r => r.id === selectedId);
    const next = rows[Math.min(rows.length - 1, Math.max(0, at + delta))];
    if (next) { setSelectedId(next.id); document.getElementById(`row-${next.id}`)?.scrollIntoView({ block: 'nearest' }); }
  }
  function back() {
    setPaneOpen(false);
    requestAnimationFrame(() => document.getElementById(`row-${selectedId}`)?.focus());
  }
  async function toggleDone() {
    if (!item || busy) return;
    const done = item.state !== 'done';
    const at = rows.findIndex(r => r.id === item.id);
    const after = rows[at + 1] ?? rows[at - 1];
    setBusy(true);
    try {
      if (done && after) setSelectedId(after.id);
      const token = await actions.setDone(item, done);
      showToast(done ? 'Marked done' : 'Reopened', done && token ? { id: item.id, token } : undefined);
    } catch (e) {
      setSelectedId(item.id);
      showToast(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function undo(u: { id: string; token: string }) {
    try { await actions.undo(u.id, u.token); setSelectedId(u.id); showToast('Restored'); } catch (e) { showToast(errorText(e)); }
  }
  const openMode = (m: Exclude<ComposerMode, null>) => { setPaneOpen(true); setMode(m); };

  useHotkeys({
    j: () => move(1),
    k: () => move(-1),
    arrowdown: () => move(1),
    arrowup: () => move(-1),
    enter: () => { setPaneOpen(true); document.querySelector<HTMLElement>('[data-pane] textarea, [data-pane] button')?.focus(); },
    r: () => { if (ask) { setPaneOpen(true); document.querySelector<HTMLElement>('[data-pane] textarea')?.focus(); } else if (item?.sources.some(s => s.kind === 'slack')) openMode('reply'); },
    s: () => { if (item && !item.taskRef && item.state !== 'done') openMode('send'); },
    w: () => { if (item && 'turn' in item && item.state !== 'done') openMode('wait'); },
    e: () => void toggleDone(),
    z: takeUndo,
    o: () => openUrl(item ? sourceHref(item) : null),
    t: () => openT3(t3Deeplink(task?.t3Link ?? ask?.t3Link)),
    '/': () => searchRef.current?.focus(),
    escape: () => {
      if (mode) setMode(null);
      else if (document.activeElement === searchRef.current) searchRef.current?.blur();
      else back();
    },
    ...Object.fromEntries(VIEWS.map((v, i) => [String(i + 1), () => setView(v)])),
  });

  if (error && !data) return <div className={styles.page}><EmptyState title="Desk unavailable">{errorText(error)}</EmptyState></div>;

  return (
    <div className={styles.page} data-pane-open={paneOpen || undefined}>
      {isLoading && !data ? <div className={styles.loading}><SkeletonRows rows={8} height={56} /></div> : (
        <DeskList rows={rows} counts={counts} view={view} onView={v => { setView(v); setSelectedId(null); }} query={query} onQuery={setQuery} searchRef={searchRef} selectedId={selectedId} onSelect={select} names={names} />
      )}
      <section className={pane.pane} data-pane aria-label="Selected">
        {ask ? <AskPane key={ask.id} ask={ask} onBack={back} />
          : item ? (
            <ItemPane item={item} task={task} allItems={items} names={names} orchestrators={data?.orchestrators ?? []} mode={mode} busy={busy}
              onMode={setMode} onDone={() => void toggleDone()} onBack={back} onSelect={id => setSelectedId(id)} rajNames={RAJ} />
          ) : <p className={pane.emptyPane}>{data ? 'Nothing selected.' : ''}</p>}
      </section>
    </div>
  );
}
