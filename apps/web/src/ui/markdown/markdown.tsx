import { useMemo, type MouseEvent } from 'react';
import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import remarkAlert from 'remark-github-blockquote-alert';
import { useLocation } from 'wouter';
import { useOrchestrators } from '../../lib/queries/use-orchestrators';
import { safeHttp, safeHttps } from '../../lib/format/slack-text';
import { remarkLenientTables } from './lenient-table';
import { languages } from './languages';
import styles from './markdown.module.css';
import { remarkRefLinks } from './ref-links';

// GitHub-flavoured markdown as React elements: raw HTML is never rendered, links are http(s) only, images https only
type PluggableList = NonNullable<Options['remarkPlugins']>;

const APP = '/app/o/';

// in-app ref links navigate without a reload; modified clicks keep browser behaviour
function AppLink({ href, children }: { href: string; children: React.ReactNode }) {
  const [, navigate] = useLocation();
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(href.slice('/app'.length));
  };
  return <a href={href} onClick={go}>{children}</a>;
}

const components: Components = {
  a: ({ href, children }) => {
    if (href?.startsWith(APP)) return <AppLink href={href}>{children}</AppLink>;
    const safe = safeHttp(href);
    return safe ? <a href={safe} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>;
  },
  img: ({ src, alt }) => {
    const safe = typeof src === 'string' ? safeHttps(src) : null;
    return safe ? <img src={safe} alt={alt ?? ''} loading="lazy" referrerPolicy="no-referrer" /> : <span className={styles.missing}>{alt || 'image'}</span>;
  },
  input: ({ checked }) => <input type="checkbox" checked={!!checked} readOnly disabled />,
};

type Node = { type: string; value?: string; children?: Node[] };

// a single newline is a line break, as in GitHub comments; agents write notes one line per fact
function remarkBreaks() {
  const walk = (node: Node) => {
    if (!node.children) return;
    node.children = node.children.flatMap(child => {
      if (child.type !== 'text' || !child.value?.includes('\n')) { walk(child); return [child]; }
      return child.value.split('\n').flatMap((value, i): Node[] => i ? [{ type: 'break' }, { type: 'text', value }] : [{ type: 'text', value }]);
    });
  };
  return (tree: Node) => walk(tree);
}

const INLINE = ['p', 'strong', 'em', 'del', 'code', 'a', 'br'];
const inlineComponents: Components = { ...components, p: ({ children }) => <>{children}</> };

type Props = { text: string; breaks?: boolean; inline?: boolean; className?: string };

// `inline` keeps one line of emphasis, code and links for clamped rows; blocks unwrap to their text
export function Markdown({ text, breaks, inline, className }: Props) {
  const { data } = useOrchestrators();
  const prefixes = (data ?? []).map(o => o.prefix).join(',');
  const repos = (data ?? []).flatMap(o => o.repos ?? []).join(',');
  const refs = useMemo((): PluggableList[number] => [remarkRefLinks, { prefixes: prefixes.split(',').filter(Boolean), repos: repos.split(',').filter(Boolean), owner: import.meta.env.VITE_GITHUB_OWNER }], [prefixes, repos]);
  if (!text.trim()) return null;
  const plugins: PluggableList = [remarkGfm, remarkLenientTables, remarkAlert, refs, ...(breaks ? [remarkBreaks] : [])];
  if (inline) {
    return (
      <span className={[styles.inline, className].filter(Boolean).join(' ')}>
        <ReactMarkdown remarkPlugins={[remarkGfm, refs]} components={inlineComponents} allowedElements={INLINE} unwrapDisallowed skipHtml>{text}</ReactMarkdown>
      </span>
    );
  }
  return (
    <div className={[styles.md, className].filter(Boolean).join(' ')}>
      <ReactMarkdown remarkPlugins={plugins} rehypePlugins={[[rehypeHighlight, { languages, ignoreMissing: true }]]} components={components} skipHtml>{text}</ReactMarkdown>
    </div>
  );
}
