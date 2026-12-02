import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from './markdown';

test('Markdown wires highlight, alerts and lenient tables', () => {
  const out = renderToStaticMarkup(<Markdown breaks text={'> [!WARNING]\n> careful\n\n```ts\nconst a = 1;\n```\n\n| a | b |\n| 1 | 2 |'} />);
  expect(out).toContain('markdown-alert-warning');
  expect(out).toContain('hljs-keyword');
  expect(out).toContain('<table>');
});
