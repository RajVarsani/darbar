import { useSWRConfig } from 'swr';
import { api } from '../../../lib/api/client';
import { patch, post } from '../../../lib/api/fetcher';
import { INBOX_KEY } from '../../../lib/queries/use-inbox';
import type { InboxItem, InboxPayload, Outcome } from '../../../lib/api/types';

const path = (id: string, route = '') => `/desk/items/${encodeURIComponent(id)}${route ? '/' + route : ''}`;
// DAR-540: a Done, Reopen, Undo or settle only counts as Raj's own when the Desk page says so; anything else is a signal for triage
export const DESK_INTENT = { headers: { 'x-darbar-intent': 'raj-desk', 'content-type': 'application/json' } };

export function useItemActions() {
  const { mutate } = useSWRConfig();
  const refresh = () => mutate(INBOX_KEY);

  // optimistic: the row leaves its view at once, the server confirms on revalidate
  async function setDone(item: InboxItem, done: boolean) {
    let token: string | undefined;
    await mutate<InboxPayload>(INBOX_KEY, async current => {
      const res = (await api.patch<InboxItem & { undoToken?: string }>(path(item.id), { done: String(done), expectedLastTs: item.lastActivityTs }, DESK_INTENT)).data;
      token = res.undoToken;
      return current;
    }, {
      optimisticData: current => current ? { ...current, items: current.items.map(i => i.id === item.id ? { ...i, state: done ? 'done' : 'needs_you', turn: i.turn ? (done ? 'done' : 'you') : undefined } : i) } : current!,
      rollbackOnError: true,
      populateCache: false,
      revalidate: true,
    });
    return token;
  }

  return {
    setDone,
    undo: async (id: string, undoToken: string) => { await api.patch(path(id), { undoToken }, DESK_INTENT); await refresh(); },
    send: async (id: string, project: string, note: string) => {
      const res = await post<{ taskRef: string }>(path(id, 'send-from-panel'), { project, note });
      await refresh();
      return res.taskRef;
    },
    link: async (id: string, project: string | null, taskRef: string | null) => { await patch(path(id), { project, taskRef }); await refresh(); },
    settle: async (id: string, outcome: Outcome, sourceId: string, text: string) => { await api.post(path(id, 'settle'), { outcome, sourceId, text }, DESK_INTENT); await refresh(); },
    setDoneWhen: async (id: string, doneWhen: string) => { await api.patch(path(id), { doneWhen }, DESK_INTENT); await refresh(); },
    merge: async (id: string, targetId: string) => { const r = await post<{ id: string }>(path(id, 'merge'), { targetId }); await refresh(); return r.id; },
    split: async (id: string, sourceId: string) => { const r = await post<{ id: string }>(path(id, 'split-out'), { sourceId }); await refresh(); return r.id; },
    waitOn: async (id: string, who: string) => { await api.put(path(id, 'waiting-on'), { who }); await refresh(); },
    stopWaiting: async (id: string) => { await api.delete(path(id, 'waiting-on')); await refresh(); },
    answer: async (taskRef: string, answer: string) => {
      const r = await post<{ delivered: boolean; deliveryError: string | null }>(`/desk/asks/${encodeURIComponent(taskRef)}/answer`, { answer });
      // every task list: the cross-orchestrator open list and any /o/:prefix page's own key
      await Promise.all([refresh(), mutate(k => typeof k === 'string' && k.startsWith('/tasks?'))]);
      return r;
    },
  };
}
