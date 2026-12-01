const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>' };
const decode = (s: string) => s.replace(/&(amp|lt|gt);/g, (_, e: string) => ENTITY[e] ?? _);

// Slack mrkdwn tokens read as their labels; React escapes the result
export function slackText(raw: string | undefined, names: Record<string, string>): string {
  return String(raw ?? '').split(/(<[^<>]*>)/).map(part => {
    if (!/^<[^<>]*>$/.test(part)) return decode(part);
    const inner = part.slice(1, -1);
    const bar = inner.indexOf('|');
    const target = bar < 0 ? inner : inner.slice(0, bar);
    const label = bar < 0 ? '' : inner.slice(bar + 1);
    if (target.startsWith('@')) return '@' + (names[target.slice(1)] || label || target.slice(1));
    if (target.startsWith('#')) return '#' + (label || target.slice(1));
    if (target.startsWith('!')) {
      const cmd = target.slice(1);
      if (/^(channel|here|everyone)$/.test(cmd)) return '@' + cmd;
      if (cmd.startsWith('subteam^')) return label || '@group';
      if (cmd.startsWith('date^')) return label;
      return label || cmd;
    }
    return decode(label || target.replace(/^mailto:/, ''));
  }).join('');
}

export function slackLink(permalink: string | undefined): string | null {
  if (!permalink || !URL.canParse(permalink)) return null;
  const url = new URL(permalink);
  if (url.origin !== 'https://app.slack.com') return null;
  return /^\/archives\/[CDG][A-Z0-9]+\/p\d+$/.test(url.pathname) ? url.href : null;
}

export function safeHttp(url: string | null | undefined): string | null {
  if (!url || !URL.canParse(url)) return null;
  const u = new URL(url);
  return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
}

export function safeHttps(url: string | null | undefined): string | null {
  const u = safeHttp(url);
  return u && u.startsWith('https:') ? u : null;
}
