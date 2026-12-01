const MIN = 60, HOUR = 3600, DAY = 86400;

export function ago(seconds: number): string {
  const s = Math.max(0, Date.now() / 1000 - seconds);
  if (s < MIN) return 'now';
  if (s < HOUR) return `${Math.floor(s / MIN)}m`;
  if (s < DAY) return `${Math.floor(s / HOUR)}h`;
  return `${Math.floor(s / DAY)}d`;
}

export const slackSeconds = (ts: string) => Number(ts);
export const isoSeconds = (iso: string) => Date.parse(iso) / 1000;

export function stamp(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
