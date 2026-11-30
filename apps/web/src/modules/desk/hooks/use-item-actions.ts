import { useSWRConfig } from 'swr';
import { patch, post } from '../../../lib/api/fetcher';
import { INBOX_KEY } from '../../../lib/queries/use-inbox';
import type { InboxItem, InboxPayload, Outcome } from '../../../lib/api/types';

const path = (id: string, route = '') => `/inbox/items/${encodeURIComponent(id)}${route ? '/' + route : ''}`;

export function useItemActions() {
  const { mutate } = useSWRConfig();
  const refresh = () => mutate(INBOX_KEY);

  // optimistic state flip so the row leaves its section immediately
  async function setDone(item: InboxItem, done: boolean) {
    let token: string | undefined;
    await mutate<InboxPayload>(INBOX_KEY, async current => {
      const res = await patch<InboxItem & { undoToken?: string }>(path(item.id), { done: String(done), expectedLastTs: item.lastActivityTs });
      token = res.undoToken;
      return current;
    }, {
      optimisticData: current => current ? { ...current, items: current.items.map(i => i.id === item.id ? { ...i, state: done ? 'done' : 'needs_you' } : i) } : current!,
      rollbackOnError: true,
      populateCache: false,
      revalidate: true,
    });
    return token;
  }

  return {
    setDone,
    undo: async (id: string, undoToken: string) => { await patch(path(id), { undoToken }); await refresh(); },
    send: async (id: string, project: string, note: string) => {
      const res = await post<{ taskRef: string }>(path(id, 'send-from-panel'), { project, note });
      await refresh();
      return res.taskRef;
    },
    link: async (id: string, project: string | null, taskRef: string | null) => { await patch(path(id), { project, taskRef }); await refresh(); },
    settle: async (id: string, outcome: Outcome, sourceId: string, text: string) => { await post(path(id, 'settle'), { outcome, sourceId, text }); await refresh(); },
    merge: async (id: string, targetId: string) => { const r = await post<{ id: string }>(path(id, 'merge'), { targetId }); await refresh(); return r.id; },
    split: async (id: string, sourceId: string) => { const r = await post<{ id: string }>(path(id, 'split-out'), { sourceId }); await refresh(); return r.id; },
  };
}
