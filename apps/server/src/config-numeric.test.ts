import { expect, test } from 'bun:test';

const load = (env: Record<string, string>) => Bun.spawnSync(['bun', '-e', "import('@darbar/core').then(m=>console.log(m.config.deskSlackFileMaxBytes,m.config.deskSlackUploadMaxFiles))"],
  { cwd: import.meta.dir, env: { ...process.env, ...env }, stderr: 'pipe', stdout: 'pipe' });

test('DESK_SLACK_FILE_MAX_BYTES and DESK_SLACK_UPLOAD_MAX_FILES that are not positive integers fail at config load', () => {
  for (const env of ([{ DESK_SLACK_FILE_MAX_BYTES: '10mb' }, { DESK_SLACK_UPLOAD_MAX_FILES: 'four' }, { DESK_SLACK_FILE_MAX_BYTES: '0' }] as Record<string, string>[])) {
    const r = load(env);
    expect([JSON.stringify(env), r.exitCode]).toEqual([JSON.stringify(env), 1]);
    expect(r.stderr.toString()).toContain('DESK_SLACK_');
  }
  const ok = load({ DESK_SLACK_FILE_MAX_BYTES: '5000000', DESK_SLACK_UPLOAD_MAX_FILES: '3' });
  expect([ok.exitCode, ok.stdout.toString().trim()]).toEqual([0, '5000000 3']);
});
