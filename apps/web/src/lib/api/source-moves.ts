import { api } from './client';

// DAR-529: move or copy one source to another item (server routes from ac90378)
export const sourceMovesOn = () => true;

const base = (itemId: string, sourceId: string) => `/desk/items/${encodeURIComponent(itemId)}/sources/${encodeURIComponent(sourceId)}`;
// the server answers with where the source now lives; its id can change when it folds into a same-thread source
// folded: the source joined a thread the target already held (no undo for that)
export type SourceMoveResult = { mode?: 'move' | 'copy'; itemId?: string; targetId?: string; sourceId?: string; folded?: boolean };

export const moveSource = (itemId: string, sourceId: string, targetId: string) =>
  api.post<SourceMoveResult>(`${base(itemId, sourceId)}/move`, { targetId }).then(r => r.data);
export const copySource = (itemId: string, sourceId: string, targetId: string) =>
  api.post<SourceMoveResult>(`${base(itemId, sourceId)}/copy`, { targetId }).then(r => r.data);
// undo of a copy: drop that source from the item that received it
export const removeSource = (itemId: string, sourceId: string) =>
  api.delete(base(itemId, sourceId)).then(r => r.data as unknown);
