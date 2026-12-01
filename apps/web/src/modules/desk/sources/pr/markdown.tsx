import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { safeHttp, safeHttps } from '../../../../lib/format/slack-text';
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

export function Markdown({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <div className={styles.md}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>{text}</ReactMarkdown>
    </div>
  );
}
