// own-property lookup for maps keyed by untrusted ids (Slack ids, shortcodes, states): never reaches Object.prototype
export function own<T>(map: Record<string, T> | null | undefined, key: string | null | undefined): T | undefined {
  return map && key != null && Object.hasOwn(map, key) ? map[key] : undefined;
}

export const ownText = (map: Record<string, string> | null | undefined, key: string | null | undefined) => {
  const v = own(map, key);
  return typeof v === 'string' ? v : undefined;
};
