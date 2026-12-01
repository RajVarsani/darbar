import { expect, test } from 'bun:test';
import { Hono } from 'hono';
import { registerWebAppRootFiles, webAppShell } from './web-app';

const dir = new URL('../../web/public/', import.meta.url).pathname;
const app = new Hono();
registerWebAppRootFiles(app, dir);
app.get('/app/*', webAppShell);

test('the icon set is served as files at the root and under /app, not as the HTML shell', async () => {
  for (const [path, type] of [['/favicon.ico', 'image/x-icon'], ['/favicon.svg', 'image/svg+xml'], ['/apple-touch-icon.png', 'image/png'],
    ['/site.webmanifest', 'application/manifest+json'], ['/app/favicon.ico', 'image/x-icon'], ['/app/favicon.svg', 'image/svg+xml'],
    ['/app/apple-touch-icon.png', 'image/png'], ['/app/icon-512.png', 'image/png'], ['/app/icon-512-maskable.png', 'image/png'],
    ['/app/site.webmanifest', 'application/manifest+json'], ['/app/brand/darbar-mark.svg', 'image/svg+xml']] as const) {
    const r = await app.request(path);
    expect([path, r.status, r.headers.get('content-type')]).toEqual([path, 200, type]);
    expect((await r.arrayBuffer()).byteLength).toBeGreaterThan(100);
  }
});

test('only the allowlist is served: no other file, no traversal; icons answer forwarded requests too, cached 300 seconds', async () => {
  for (const path of ['/app/package.json', '/app/brand/../../package.json', '/app/%2e%2e/index.html', '/brand/darbar-mark.svg', '/index.html']) {
    expect([path, (await app.request(path)).headers.get('content-type')?.includes('image') ?? false]).toEqual([path, false]);
  }
  for (const headers of [{ 'x-forwarded-host': 'darbar.example.com' }, { 'x-forwarded-host': '' }]) {
    for (const path of ['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png', '/app/favicon.svg']) {
      const r = await app.request(path, { headers });
      expect([path, r.status, r.headers.get('cache-control')]).toEqual([path, 200, 'public, max-age=300']);
    }
  }
  expect((await app.request('/app/package.json', { headers: { 'x-forwarded-host': 'x' } })).headers.get('content-type')).not.toContain('image');
});
