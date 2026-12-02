type Node = { type: string; value?: string; url?: string; children?: Node[] };
type Options = { prefixes: string[]; repos: string[]; owner?: string };

const REF = /\b([A-Z][A-Z0-9]{1,9})-(?:(FB)-)?(\d+)\b|(?<![\w/@.-])((?:[\w.-]+\/)?[\w.-]+)#(\d+)\b/g;
const SKIP = new Set(['link', 'linkReference', 'definition']);

// task and feedback ids go to the in-app board, repo#n to the GitHub pull route for repos an orchestrator lists
// a bare repo name needs `owner` (VITE_GITHUB_OWNER) to link; owner/name entries always do
export function remarkRefLinks({ prefixes, repos, owner: defaultOwner }: Options) {
  const known = new Set(prefixes.map(p => p.toUpperCase()));
  const repoOf = new Map(repos.flatMap(r => {
    const [owner, name] = r.includes('/') ? r.split('/') : [defaultOwner, r];
    return owner === undefined ? [] : [[name!.toLowerCase(), `${owner}/${name}`] as const];
  }));

  const linkify = (value: string): Node[] | null => {
    const out: Node[] = [];
    let last = 0;
    for (const m of value.matchAll(REF)) {
      let url: string | null = null;
      if (m[1]) {
        const prefix = m[1];
        if (known.has(prefix)) url = `/app/o/${prefix}${m[2] ? '' : `?task=${prefix}-${m[3]}`}`;
      } else {
        const name = m[4]!.split('/').pop()!.toLowerCase();
        const repo = repoOf.get(name);
        if (repo && (!m[4]!.includes('/') || m[4]!.toLowerCase() === repo.toLowerCase())) url = `https://github.com/${repo}/pull/${m[5]}`;
      }
      if (!url) continue;
      if (m.index > last) out.push({ type: 'text', value: value.slice(last, m.index) });
      out.push({ type: 'link', url, children: [{ type: 'text', value: m[0] }] });
      last = m.index + m[0].length;
    }
    if (!out.length) return null;
    if (last < value.length) out.push({ type: 'text', value: value.slice(last) });
    return out;
  };

  const walk = (node: Node) => {
    if (!node.children || SKIP.has(node.type)) return;
    node.children = node.children.flatMap(child => {
      if (child.type !== 'text') { walk(child); return [child]; }
      return linkify(child.value ?? '') ?? [child];
    });
  };
  return (tree: Node) => walk(tree);
}
