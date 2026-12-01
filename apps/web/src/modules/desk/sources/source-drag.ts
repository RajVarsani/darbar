// the source tab being dragged right now; one window, one drag, so module state is enough for the drop targets
export type SourceDrag = { itemId: string; sourceIds: string[]; label: string };
let current: SourceDrag | null = null;
export const startSourceDrag = (d: SourceDrag) => { current = d; };
export const endSourceDrag = () => { current = null; };
export const sourceDrag = () => current;
export type SourceAction = (kind: 'move' | 'copy', drag: SourceDrag, targetId: string) => void;
