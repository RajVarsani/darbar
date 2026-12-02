import { describe, expect, test } from 'bun:test';
import ReactMarkdown from 'react-markdown';
import { renderToStaticMarkup } from 'react-dom/server';
import remarkGfm from 'remark-gfm';
import { remarkLenientTables } from './lenient-table';
import { remarkRefLinks } from './ref-links';

const render = (text: string, plugins: unknown[]) => renderToStaticMarkup(<ReactMarkdown remarkPlugins={[remarkGfm, ...plugins] as never}>{text}</ReactMarkdown>);
const tables = (text: string) => render(text, [remarkLenientTables]);
const refs = (text: string) => render(text, [[remarkRefLinks, { prefixes: ['DAR', 'ONCALL'], repos: ['api', 'Acme/web'], owner: 'Acme' }]]);

describe('remarkLenientTables', () => {
  test('pipe rows without a delimiter row become a table, first row is the header', () => {
    const out = tables('| metric | now |\n| a | **1** |\n| b | 2 |');
    expect(out).toContain('<table>');
    expect(out).toContain('<th>metric</th><th>now</th>');
    expect(out).toContain('<td>a</td><td><strong>1</strong></td>');
    expect(out.match(/<tr>/g)).toHaveLength(3);
  });

  test('prose before and after the run stays in paragraphs', () => {
    const out = tables('a = prod input.\n| x | y |\n| 1 | 2 |\nBlanking is all the cap.');
    expect(out).toContain('<p>a = prod input.</p>');
    expect(out).toContain('<td>1</td>');
    expect(out).toContain('<p>Blanking is all the cap.</p>');
  });

  test('a lone pipe line stays text and short rows are padded', () => {
    expect(tables('| just one |')).not.toContain('<table>');
    expect(tables('| a | b |\n| c |').match(/<td><\/td>/g)).toHaveLength(1);
  });

  test('pipes inside inline code do not split cells', () => {
    expect(tables('| k | v |\n| `a|b` | 1 |')).toContain('<td><code>a|b</code></td>');
  });

  test('a real GFM table is left alone', () => {
    expect(tables('| a | b |\n|---|---|\n| 1 | 2 |').match(/<table>/g)).toHaveLength(1);
  });
});

describe('remarkRefLinks', () => {
  test('task ids link to the in-app task route', () => {
    expect(refs('see DAR-540 and ONCALL-278.')).toContain('<a href="/app/o/DAR?task=DAR-540">DAR-540</a>');
    expect(refs('ONCALL-278')).toContain('href="/app/o/ONCALL?task=ONCALL-278"');
  });

  test('feedback ids link to the board, not as a task', () => {
    const out = refs('DAR-FB-232');
    expect(out).toContain('href="/app/o/DAR"');
    expect(out).not.toContain('task=');
  });

  test('repo#n links only for known repos', () => {
    expect(refs('merged api#1201')).toContain('href="https://github.com/Acme/api/pull/1201"');
    expect(refs('web#2112')).toContain('href="https://github.com/Acme/web/pull/2112"');
    expect(refs('other#12')).not.toContain('<a');
  });

  test('unknown prefixes, code, shas and existing links stay as they are', () => {
    expect(refs('UTF-8 and SHA-256')).not.toContain('<a');
    expect(refs('`DAR-540`')).not.toContain('<a');
    expect(refs('43239983 and abcdef1234567')).not.toContain('<a');
    expect(refs('[DAR-540](https://x.test)')).toContain('href="https://x.test"');
    expect(refs('[DAR-540](https://x.test)').match(/<a /g)).toHaveLength(1);
  });
});
