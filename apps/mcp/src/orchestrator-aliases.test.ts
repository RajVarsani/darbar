import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('each new MCP name has one legacy alias with identical calls and results', async () => {
  const listener = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      const { pathname, search } = new URL(request.url);
      const body = await request.json().catch(() => null);
      return Response.json({ method: request.method, path: pathname + search, body });
    },
  });
  const client = new Client({ name: 'darbar-alias-test', version: '1.0.0' });
  const member = { name: 'builder', kind: 'helper', brief: 'Build tasks' };
  const crew = [member];
  const id = "a".repeat(32);
  const aliases = [
    ['list_items', 'list_desk_items', { orchestrator: 'TST' }],
    ['get_item', 'get_desk_item', { id }],
    ['send_item_to_orchestrator', 'send_desk_item_to_orchestrator', { id, orchestrator: 'TST' }],

    ['list_projects', 'list_orchestrators', { archived: 'all' }],
    ['create_project', 'create_orchestrator', { name: 'Fixture', prefix: 'TST', crew }],
    ['archive_project', 'archive_orchestrator', { orchestrator: 'TST' }],
    ['unarchive_project', 'unarchive_orchestrator', { orchestrator: 'TST' }],
    ['get_project_context', 'get_orchestrator_context', { orchestrator: 'TST' }],
    ['get_project_config', 'get_orchestrator_config', { orchestrator: 'TST' }],
    ['get_project_events', 'get_orchestrator_events', { orchestrator: 'TST', limit: 3 }],
    ['set_agents', 'set_crew', { orchestrator: 'TST', crew }],
    ['add_agent', 'add_crew_member', { orchestrator: 'TST', ...member }],
    ['update_agent', 'update_crew_member', { orchestrator: 'TST', name: 'builder', brief: 'Updated' }],
    ['remove_agent', 'remove_crew_member', { orchestrator: 'TST', name: 'builder' }],
  ] as const;
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL('./server.ts', import.meta.url))],
      env: { MC_API: listener.url.origin, T3CODE_THREAD_ID: '' },
    }));
    const { tools } = await client.listTools();
    expect(tools.filter(tool => tool.description?.startsWith('Alias of ')).length).toBe(aliases.length);
    for (const [legacyName, name, args] of aliases) {
      const legacy = tools.find(tool => tool.name === legacyName);
      const canonical = tools.find(tool => tool.name === name);
      expect(legacy?.description).toStartWith(`Alias of ${name}, kept for the v2 transition`);
      expect(legacy?.inputSchema).toEqual(canonical?.inputSchema);

      const { orchestrator, crew, ...rest } = args as Record<string, unknown>;
      const legacyArgs = { ...rest, project: orchestrator, agents: crew };
      const result = await client.callTool({ name, arguments: args });
      if (result.isError) console.log('ERRTOOL', name, JSON.stringify(result.content).slice(0,300));
      expect(result.isError).toBe(false);
      expect(await client.callTool({ name: legacyName, arguments: legacyArgs })).toEqual(result);
      expect(await client.callTool({ name, arguments: legacyArgs })).toEqual(result);
      expect(await client.callTool({ name: legacyName, arguments: args })).toEqual(result);
    }

    for (const [name, args] of [
      ['create_task', { title: 'Example' }],
      ['my_tasks', { assignee: 'builder' }],
      ['list_items', {}],
      ['send_item_to_orchestrator', { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }],
      ['recall', { q: 'Example' }],
    ] as const) {
      const result = await client.callTool({ name, arguments: { ...args, orchestrator: 'TST' } });
      expect(result.isError).toBe(false);
      expect(await client.callTool({ name, arguments: { ...args, project: 'TST' } })).toEqual(result);
    }

    const shared = await client.callTool({ name: 'get_board', arguments: { capId: 'test-cap' } });
    expect(shared.isError).toBe(false);
    expect(JSON.stringify(shared.content)).toContain('/p/test-cap');

    const remember = (node: object) => client.callTool({ name: 'remember', arguments: { node } });
    const remembered = await remember({ name: 'Example', orchestrator: 'TST' });
    expect(remembered.isError).toBe(false);
    expect(remembered).toEqual(await remember({ name: 'Example', project: 'TST' }));

    expect((await client.callTool({ name: 'get_orchestrator_config', arguments: {} })).isError).toBe(true);
    expect((await client.callTool({ name: 'set_crew', arguments: { orchestrator: 'TST' } })).isError).toBe(true);
  } finally {
    await client.close();
    listener.stop(true);
  }
});
