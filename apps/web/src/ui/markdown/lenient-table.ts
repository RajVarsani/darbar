type Node = { type: string; value?: string; children?: Node[] };

const DELIMITER = /^[\s|:-]+$/;
const text = (value: string): Node => ({ type: 'text', value });

// agents write pipe rows without the GFM delimiter row; a run of 2+ such lines in a paragraph becomes a table
function splitLines(nodes: Node[]): Node[][] {
  const lines: Node[][] = [[]];
  for (const n of nodes) {
    if (n.type !== 'text' || !n.value?.includes('\n')) { lines.at(-1)!.push(n); continue; }
    n.value.split('\n').forEach((part, i) => {
      if (i) lines.push([]);
      if (part) lines.at(-1)!.push(text(part));
    });
  }
  return lines;
}

function isRow(line: Node[]) {
  const first = line[0], last = line.at(-1);
  return first?.type === 'text' && last?.type === 'text' && first.value!.trimStart().startsWith('|') && last.value!.trimEnd().endsWith('|');
}

function cellsOf(line: Node[]): Node[][] {
  const cells: Node[][] = [[]];
  for (const n of line) {
    if (n.type !== 'text') { cells.at(-1)!.push(n); continue; }
    n.value!.split('|').forEach((part, i) => {
      if (i) cells.push([]);
      if (part) cells.at(-1)!.push(text(part));
    });
  }
  const inner = cells.slice(1, -1);
  for (const cell of inner) {
    if (cell[0]?.type === 'text') cell[0].value = cell[0].value!.trimStart();
    const end = cell.at(-1);
    if (end?.type === 'text') end.value = end.value!.trimEnd();
  }
  return inner.map(cell => cell.filter(n => n.type !== 'text' || n.value));
}

function toBlocks(paragraph: Node): Node[] {
  const lines = splitLines(paragraph.children ?? []).filter(l => l.length);
  const out: Node[] = [];
  let prose: Node[][] = [];
  const flushProse = () => {
    if (!prose.length) return;
    const children = prose.flatMap((l, i) => (i ? [text('\n'), ...l] : l));
    out.push({ type: 'paragraph', children });
    prose = [];
  };
  for (let i = 0; i < lines.length;) {
    let j = i;
    while (j < lines.length && isRow(lines[j]!)) j++;
    const run = lines.slice(i, j).filter(l => !(l.length === 1 && l[0]!.type === 'text' && DELIMITER.test(l[0]!.value!)));
    if (run.length >= 2) {
      flushProse();
      const rows = run.map(cellsOf);
      const width = Math.max(...rows.map(r => r.length));
      out.push({
        type: 'table',
        children: rows.map(r => ({
          type: 'tableRow',
          children: Array.from({ length: width }, (_, c) => ({ type: 'tableCell', children: r[c] ?? [] })),
        })),
      });
      i = j;
    } else {
      prose.push(lines[i]!);
      i++;
    }
  }
  flushProse();
  return out;
}

function walk(node: Node) {
  if (!node.children) return;
  node.children = node.children.flatMap(child => {
    if (child.type !== 'paragraph' || !child.children?.some(c => c.type === 'text' && c.value!.includes('|'))) { walk(child); return [child]; }
    const blocks = toBlocks(child);
    return blocks.some(b => b.type === 'table') ? blocks : [child];
  });
}

export function remarkLenientTables() {
  return (tree: Node) => walk(tree);
}
