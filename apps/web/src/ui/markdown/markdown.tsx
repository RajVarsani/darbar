import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { safeHttp, safeHttps } from '../../lib/format/slack-text';
import styles from './markdown.module.css';

// GitHub-flavoured markdown as React elements: raw HTML is never rendered, links are http(s) only, images https only
const components: Components = {
  a: ({ href, children }) => {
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
  if (!text.trim()) return null;
  const plugins = breaks ? [remarkGfm, remarkBreaks] : [remarkGfm];
  if (inline) {
    return (
      <span className={[styles.inline, className].filter(Boolean).join(' ')}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={inlineComponents} allowedElements={INLINE} unwrapDisallowed skipHtml>{text}</ReactMarkdown>
      </span>
    );
  }
  return (
    <div className={[styles.md, className].filter(Boolean).join(' ')}>
      <ReactMarkdown remarkPlugins={plugins} components={components} skipHtml>{text}</ReactMarkdown>
    </div>
  );
}
