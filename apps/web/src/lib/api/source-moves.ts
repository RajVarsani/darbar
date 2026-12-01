import { api } from './client';

// DAR-529: move or copy one source to another item. Built against the row's description before the server half
// landed: `READY` stays false (no drag, no menu) until DAR-529's notes say SERVER HALF DONE and these paths match.
// Vite dev can preview with localStorage darbar.sourceMoves = 'preview'.
const READY = false;
const preview = () => { if (!import.meta.env.DEV) return false; try { return localStorage.getItem('darbar.sourceMoves') === 'preview'; } catch { return false; } };
export const sourceMovesOn = () => READY || preview();

const base = (itemId: string, sourceId: string) => `/desk/items/${encodeURIComponent(itemId)}/sources/${encodeURIComponent(sourceId)}`;
// the server answers with where the source now lives; its id can change when it folds into a same-thread source
export type SourceMoveResult = { targetId?: string; sourceId?: string };

export const moveSource = (itemId: string, sourceId: string, targetId: string) =>
  api.post<SourceMoveResult>(`${base(itemId, sourceId)}/move`, { targetId }).then(r => r.data);
export const copySource = (itemId: string, sourceId: string, targetId: string) =>
  api.post<SourceMoveResult>(`${base(itemId, sourceId)}/copy`, { targetId }).then(r => r.data);
// undo of a copy: drop that source from the item that received it
export const removeSource = (itemId: string, sourceId: string) =>
  api.delete(base(itemId, sourceId)).then(r => r.data as unknown);
