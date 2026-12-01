// T3 emits desktop deep links as t3-thread://v2/<environmentId>/<threadId> with both ids raw (no
// percent-encoding), while the http t3Link carries them encoded in /<env>/<thread>. Rebuild the raw form from the http path.
export function t3Deeplink(url: string | null | undefined): string | null {
  if (!url || !URL.canParse(url)) return null;
  const parts = new URL(url).pathname.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  try {
    const [env, thread] = parts.map(decodeURIComponent);
    return env && thread && /^[\w-]+$/.test(env) && !/\s/.test(thread) ? `t3-thread://v2/${env}/${thread}` : null;
  } catch { return null; }
}

// a custom scheme hands off to the desktop app; navigate in place, since a new tab would stay blank
export const openT3 = (deeplink: string | null | undefined) => { if (deeplink) window.location.assign(deeplink); };
