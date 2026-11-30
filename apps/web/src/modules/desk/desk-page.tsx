import { useEffect, useRef, useState } from 'react';
import { errorText } from '../../lib/api/client';
import { useInbox } from '../../lib/queries/use-inbox';
import { SECTIONS } from '../../lib/format/labels';
import { useHotkeys } from '../../lib/keys/use-hotkeys';
import { SkeletonRows } from '../../ui/skeleton/skeleton';
import { EmptyState } from '../../ui/empty-state/empty-state';
import type { ComposerMode } from './composer/composer';
import { ItemDetail } from './detail/item-detail';
import { useInboxView } from './hooks/use-inbox-view';
import { useItemActions } from './hooks/use-item-actions';
import { ItemList } from './list/item-list';
import { ListHeader, syncText } from './list/list-header';
import { SectionMetrics } from './list/section-metrics';
import { SearchBar } from './list/search-bar';
import { UndoToast } from './undo-toast/undo-toast';
import { setSection } from './hooks/section-store';
import styles from './desk-page.module.css';

const initialItem = () => {
  const id = new URLSearchParams(location.search).get('item');
  return id && /^[a-f0-9]{32}$/.test(id) ? id : null;
};

export function DeskPage() {
  const { data, error, isLoading } = useInbox();
  const view = useInboxView(data);
  const actions = useItemActions();
  const [selectedId, setSelectedId] = useState<string | null>(initialItem);
  const [mobileOpen, setMobileOpen] = useState(() => !!initialItem());
  const [mode, setMode] = useState<ComposerMode>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ message: string; undo?: { id: string; token: string } } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const deepLink = useRef(initialItem());

  const list = view.list;
  const all = data?.items ?? [];
  const selected = all.find(i => i.id === selectedId);

  // keep a selection inside the visible section
  useEffect(() => {
    if (!data) return;
    const linked = deepLink.current ? all.find(i => i.id === deepLink.current) : undefined;
    deepLink.current = null;
    if (linked && linked.state !== view.section) { setSection(linked.state); return; }
    if (!selectedId || !list.some(i => i.id === selectedId)) setSelectedId(list[0]?.id ?? null);
  }, [data, list, selectedId, view.section, all]);

  useEffect(() => {
    const url = new URL(location.href);
    if (selectedId) url.searchParams.set('item', selectedId); else url.searchParams.delete('item');
    url.searchParams.set('section', view.section);
    history.replaceState(history.state, '', url);
  }, [selectedId, view.section]);

  useEffect(() => { setMode(null); }, [selectedId]);

  function select(id: string) {
    setSelectedId(id);
    setMobileOpen(true);
  }
  function move(delta: number) {
    if (!list.length) return;
    const at = list.findIndex(i => i.id === selectedId);
    const next = list[Math.min(list.length - 1, Math.max(0, at + delta))];
    if (next) {
      setSelectedId(next.id);
      document.getElementById(`item-${next.id}`)?.scrollIntoView({ block: 'nearest' });
    }
  }
  function showToast(message: string, undo?: { id: string; token: string }) {
    clearTimeout(toastTimer.current);
    setToast({ message, undo });
    toastTimer.current = setTimeout(() => setToast(null), undo ? 8000 : 4000);
  }
  async function toggleDone() {
    if (!selected || busy) return;
    const done = selected.state !== 'done';
    const at = list.findIndex(i => i.id === selected.id);
    const after = list[at + 1] ?? list[at - 1];
    setBusy(true);
    try {
      if (done && after) setSelectedId(after.id);
      const token = await actions.setDone(selected, done);
      showToast(done ? 'Marked done' : 'Reopened', done && token ? { id: selected.id, token } : undefined);
    } catch (e) {
      setSelectedId(selected.id);
      showToast(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function undo() {
    const u = toast?.undo;
    if (!u) return;
    try {
      await actions.undo(u.id, u.token);
      setSelectedId(u.id);
      showToast('Restored');
    } catch (e) { showToast(errorText(e)); }
  }

  useHotkeys({
    j: () => move(1),
    k: () => move(-1),
    arrowdown: () => move(1),
    arrowup: () => move(-1),
    enter: () => { setMobileOpen(true); document.querySelector<HTMLElement>('[data-composer-focus], [aria-label="Item"] button')?.focus(); },
    e: () => void toggleDone(),
    z: () => void undo(),
    s: () => { if (selected && !selected.taskRef && selected.state !== 'done') setMode('send'); },
    r: () => { if (selected?.sources.some(s => s.kind === 'slack')) setMode('reply'); },
    m: () => { if (selected) setMode('group'); },
    '/': () => searchRef.current?.focus(),
    escape: () => {
      if (mode) setMode(null);
      else if (document.activeElement === searchRef.current) searchRef.current?.blur();
      else setMobileOpen(false);
    },
    ...Object.fromEntries(SECTIONS.map((s, i) => [String(i + 1), () => view.setSection(s)])),
  });

  if (error && !data) {
    return <div className={styles.page}><EmptyState title="Desk unavailable">{errorText(error)}</EmptyState></div>;
  }

  return (
    <div className={styles.page} data-mobile-open={mobileOpen || undefined}>
      <header className={styles.band}>
        <div className={styles.titles}>
          <h1 className={styles.title}>Desk</h1>
          <p className={styles.sync} data-bad={data?.status?.lastError ? '' : undefined} title={data?.status?.lastError ?? data?.status?.warnings?.join('\n') ?? ''}><i aria-hidden="true" />{syncText(data?.status)}</p>
        </div>
        <div className={styles.metrics}><SectionMetrics items={all} section={view.section} onPick={setSection} /></div>
      </header>
      <section className={styles.listPane} aria-label="Items">
        <ListHeader
          count={list.length}
          orchestrators={data?.orchestrators ?? []}
          filter={view.filter}
          onFilter={view.setFilter}
          orchestrator={view.orchestrator}
          onOrchestrator={view.setOrchestrator}
        />
        <div className={styles.listSlot}>
          {isLoading && !data ? <SkeletonRows rows={8} height={64} /> : (
            <ItemList names={data?.names ?? {}} items={list} selectedId={selectedId} onSelect={select} section={view.section} searching={!!view.query || view.filter !== 'all' || !!view.orchestrator} />
          )}
        </div>
        <SearchBar query={view.query} onQuery={view.setQuery} searchRef={searchRef} />
      </section>
      <ItemDetail
        item={selected}
        mobileOpen={mobileOpen}
        allItems={all}
        names={data?.names ?? {}}
        orchestrators={data?.orchestrators ?? []}
        mode={mode}
        busy={busy}
        onMode={setMode}
        onDone={() => void toggleDone()}
        onBack={() => setMobileOpen(false)}
        onSelect={id => { setSelectedId(id); }}
      />
      <UndoToast message={toast?.message ?? null} canUndo={!!toast?.undo} onUndo={() => void undo()} />
    </div>
  );
}
