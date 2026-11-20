// One tick's thread selection: visit the watched set, strip the prefix from every state doc that is not watched.
export const watchedSet = (enrolled: string[], projects: { t3ThreadId?: string | null; archivedAt?: Date | null }[]) =>
  [...new Set([...enrolled, ...projects.filter((p) => p.t3ThreadId && !p.archivedAt).map((p) => p.t3ThreadId!)])];

export type SweepDeps = {
  watched(): Promise<string[]>;
  visit(threadId: string): Promise<boolean>; // true when the thread was actually watched
  unstripped(): Promise<string[]>; // state docs whose title prefix has not been stripped
  strip(threadId: string): Promise<void>;
};

export async function sweep(d: SweepDeps) {
  const kept = new Set<string>();
  for (const id of await d.watched()) if (await d.visit(id)) kept.add(id);
  for (const id of await d.unstripped()) if (!kept.has(id)) await d.strip(id);
}
