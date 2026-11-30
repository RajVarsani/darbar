import { afterAll, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { api, project, req, reset, teardown } from '../../server/src/test-harness';
import type { TaskStatus } from '@darbar/core';

afterAll(teardown);

test('inbox handoff and every update_task status work through the MCP stdio tools', async () => {
  await reset();
  const target = await project({
    pipeline: { reviews: [], autoAdvance: false },
    agents: [{ name: 'reviewer', kind: 'lane-manager', brief: 'Reviews changes' }],
    stakeholders: [{ name: 'Original Reporter', slackUserId: 'U0MCP' }],
  });
  const intake = await req<{ id: string }>('POST', '/inbox/gabbar', {
    channel: 'D0MCP', channelType: 'im', ts: '1796040001.000000',
    senderId: 'U0MCP', senderName: 'MCP tester', text: 'Please fix the export', summary: 'Fix export',
  });
  expect(intake.status).toBe(200);
  const listener = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch: request => api.fetch(request),
  });
  const client = new Client({ name: 'darbar-item-test', version: '1.0.0' });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL('./server.ts', import.meta.url))],
      env: { MC_API: listener.url.href.replace(/\/$/, '') },
    }));
    async function call(name: string, args: Record<string, unknown>) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError ?? false).toBe(false);
      const content = result.content as { text: string }[];
      return JSON.parse(content[0]!.text);
    }
    const id = intake.body.id;
    expect((await call('list_items', {})).items.map((item: { id: string }) => item.id)).toContain(id);
    const sent = await call('send_item_to_orchestrator', { id, project: target.prefix, note: 'Investigate the export' });
    const taskRef = sent.taskRef;
    const expected: [TaskStatus, string][] = [
      ['todo', 'with_orchestrator'], ['backlog', 'with_orchestrator'], ['blocked', 'with_orchestrator'],
      ['in_progress', 'with_orchestrator'], ['in_review', 'needs_you'], ['qa', 'needs_you'],
      ['done', 'done'], ['cancelled', 'needs_you'],
    ];
    for (const [status, state] of expected) {
      await call('update_task', { taskRef, status, ...(status === 'cancelled' ? { notes: 'Superseded by the reporting change' } : {}) });
      const item = await call('get_item', { id });
      expect(item).toMatchObject({ taskRef, state, closedBy: status === 'done' ? 'orchestrator' : null });
      if (status === 'cancelled') expect(item.why).toContain('Superseded by the reporting change');
      if (status === 'qa' || status === 'in_review') expect(item.why).toContain('Review shipped work');
    }
    expect(await call('get_item', { id })).toMatchObject({
      handoffNote: { author: 'orchestrator', text: 'Investigate the export' },
    });
    const tools = (await client.listTools()).tools.map(tool => tool.name);
    expect(tools).not.toContain('settle_item');
    await req('POST', '/inbox/items/' + id + '/settle', { outcome: 'rejected', text: 'Owner-only draft' });
    expect(await call('get_item', { id })).not.toHaveProperty('replyDraft');
    expect((await call('list_items', {})).items[0]).not.toHaveProperty('replyDraft');
    expect(await call('file_feedback', { project: target.prefix, author: 'Original Reporter', body: 'Review finding' }))
      .toMatchObject({ author: 'Original Reporter', authorType: 'agent' });
  } finally {
    await client.close();
    listener.stop(true);
  }
}, 10_000);
