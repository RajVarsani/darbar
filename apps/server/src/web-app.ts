import type { Context, Hono } from 'hono';

// DAR-475: the React app built to apps/web/dist, served at /app. Local only, like /inbox:
// the proxy marks public requests with x-forwarded-host and /app is never on its allowlist.
const dist = new URL('../../web/dist/', import.meta.url).pathname;
const ASSET = /^[A-Za-z0-9._-]+$/;
const LOCAL_ONLY = 'the Darbar app is local only';

export async function webAppAsset(c: Context) {
  if (c.req.header('x-forwarded-host') !== undefined) return c.text(LOCAL_ONLY, 403);
  const name = c.req.param('name') ?? '';
  if (!ASSET.test(name)) return c.text('not found', 404);
  const f = Bun.file(`${dist}assets/${name}`);
  if (!(await f.exists())) return c.text('not found', 404);
  return new Response(f, { headers: { 'cache-control': 'public, max-age=31536000, immutable' } });
}

export async function webAppShell(c: Context) {
  if (c.req.header('x-forwarded-host') !== undefined) return c.text(LOCAL_ONLY, 403);
  const f = Bun.file(`${dist}index.html`);
  if (!(await f.exists())) return c.text('apps/web is not built: bun run --filter @darbar/web build', 503);
  return c.html(await f.text(), 200, { 'cache-control': 'no-cache' });
}

// The icon set the built index.html links (/app/favicon.ico ...) and browsers ask for at the root (/favicon.ico).
// A fixed allowlist: the /app/* shell catch-all would otherwise answer these with HTML.
const ROOT_FILES: Record<string, string> = {
  'favicon.ico': 'image/x-icon',
  'favicon.svg': 'image/svg+xml',
  'apple-touch-icon.png': 'image/png',
  'icon-512.png': 'image/png',
  'icon-512-maskable.png': 'image/png',
  'site.webmanifest': 'application/manifest+json',
  'brand/darbar-mark.svg': 'image/svg+xml',
};
export function webAppRootFile(name: string, dir = dist) {
  return async (c: Context) => {
    // icons only: answered to local and forwarded requests alike, short cache so a new mark shows quickly
    const f = Bun.file(`${dir}${name}`);
    if (!(await f.exists())) return c.text('not found', 404);
    return new Response(f, { headers: { 'content-type': ROOT_FILES[name]!, 'cache-control': 'public, max-age=300' } });
  };
}
/** Register before the `/app/*` shell route. */
export function registerWebAppRootFiles(app: Hono, dir = dist) {
  for (const name of Object.keys(ROOT_FILES)) {
    app.get('/app/' + name, webAppRootFile(name, dir));
    if (!name.includes('/')) app.get('/' + name, webAppRootFile(name, dir));
  }
}
