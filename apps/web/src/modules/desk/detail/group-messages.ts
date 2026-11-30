import type { ItemMessage, ItemSource } from '../../../lib/api/types';

export type MessageGroup = { key: string; author: string; via: ItemMessage['via']; source?: ItemSource; newSource: boolean; messages: ItemMessage[] };

const GAP_SECONDS = 300;

// consecutive messages from one author in one source within five minutes share a header
export function groupMessages(messages: ItemMessage[], sources: ItemSource[]): MessageGroup[] {
  const byId = new Map(sources.map(s => [s.id, s]));
  const out: MessageGroup[] = [];
  let lastSource: string | undefined;
  for (const m of messages.toSorted((a, b) => Number(a.ts) - Number(b.ts))) {
    const prev = out.at(-1);
    const prevMsg = prev?.messages.at(-1);
    const author = m.userName ?? m.user ?? 'Unknown';
    const same = prev && prevMsg && prev.author === author && prev.via === m.via && prevMsg.sourceId === m.sourceId
      && Number(m.ts) - Number(prevMsg.ts) < GAP_SECONDS;
    if (same) { prev.messages.push(m); continue; }
    out.push({ key: m.ts, author, via: m.via, source: m.sourceId ? byId.get(m.sourceId) : undefined, newSource: m.sourceId !== lastSource && sources.length > 1, messages: [m] });
    lastSource = m.sourceId;
  }
  return out;
}
