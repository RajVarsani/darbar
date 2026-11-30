import { expect, test } from 'bun:test';
import type { SlackInboxMessage } from '@darbar/core';
import { dmTaskEvidence, workItemEvidence } from './slack-work-item';

const projects = new Map([['DAR', { prefix: 'DAR', capId: 'sample-cap' }]]);
const pr = 'https://github.com/example/widgets/pull/17';
const message = (text: string, ts = '100.0'): SlackInboxMessage => ({ text, ts, via: null, user: 'USAMPLE', userName: 'Example' });
const evidence = (messages: SlackInboxMessage[], threadTs: string | null = messages[0]?.ts ?? null, taskRef: string | null = null) =>
  workItemEvidence({ messages, threadTs, taskRef }, projects);
const ref = (text: string, taskRef: string | null = null) => evidence([message(text)], '100.0', taskRef).workItemKey;

test('legacy evidence keys preserve repository, provider, issue type and workspace', () => {
  const rows = [
    ref(`Review ${pr}`),
    ref(`Review ${pr.replace('widgets', 'gadgets')}`),
    ref(pr.replace('/pull/', '/issues/')),
    ref('https://linear.app/example/issue/DAR-17/example-title'),
    ref('https://linear.app/another/issue/DAR-17/example-title'),
    ref('Please see DAR-17'),
  ];
  expect(new Set(rows).size).toBe(rows.length);
  expect(rows.every(Boolean)).toBe(true);
  expect(ref('Please see', 'DAR-17')).toBe(rows[5]!);
  expect(ref('https://another.example/issue/DAR-17')).toBeNull();
  expect(ref('Please see DAR-18', 'DAR-17')).toBeNull();
});

test('legacy evidence avoids ambiguous review references and retains a matching follow-up', () => {
  const root = message(`Please review ${pr}`);
  const repeat = message('Can you review this again?', '105.0');
  const unrelated = message('Can you investigate webhooks?', '106.0');
  expect(ref(`Review ${pr} and ${pr.replace('/17', '/18')}`)).toBeNull();
  expect(evidence([root, unrelated]).workItemKey).toBeNull();
  expect(evidence([root, repeat]).workItemInherited).toBe(true);
  expect(evidence([root, repeat]).workItemKey).toBe(ref(root.text));
});

test('DM completion evidence requires a task reference that scopes the request', () => {
  const href = '/p/sample-cap#/t/DAR-17';
  for (const title of [`Can you record a separate audio version? Earlier work: ${href}`, `Please send a recording. See ${href} for an example.`,
    'Can you record a separate audio version? It is for DAR-17 only as context.']) {
    expect(dmTaskEvidence({ title, taskRef: null }, projects)).toBeNull();
  }
  for (const title of [`Can you send a recording for <${href}|this task>?`, 'Can you send a recording for DAR-17?', href]) {
    expect(dmTaskEvidence({ title, taskRef: null }, projects)).toBe('DAR-17');
  }
});
