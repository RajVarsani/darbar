import type { LinState } from '../../../../lib/api/types';

const HEX = /^#[0-9a-fA-F]{6}$/;
export const hex = (c: string | null | undefined, fallback = 'var(--text-tertiary)') => (c && HEX.test(c) ? c : fallback);

// Linear's workflow-state icons, by state type, in the state's own colour
export function StateIcon({ state, size = 14 }: { state: LinState | null | undefined; size?: number }) {
  const type = state?.type ?? 'unstarted';
  const c = hex(state?.color);
  const common = { width: size, height: size, viewBox: '0 0 14 14', 'aria-label': state?.name ?? 'State', role: 'img' as const };
  if (type === 'completed') return <svg {...common}><circle cx="7" cy="7" r="6" fill={c} /><path d="M4.4 7.2l1.8 1.8 3.5-3.7" fill="none" stroke="var(--bg-surface)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  if (type === 'canceled') return <svg {...common}><circle cx="7" cy="7" r="6" fill={c} /><path d="M5 5l4 4M9 5l-4 4" stroke="var(--bg-surface)" strokeWidth="1.5" strokeLinecap="round" /></svg>;
  if (type === 'backlog') return <svg {...common}><circle cx="7" cy="7" r="5.6" fill="none" stroke={c} strokeWidth="1.5" strokeDasharray="1.6 1.9" /></svg>;
  if (type === 'started') return <svg {...common}><circle cx="7" cy="7" r="5.6" fill="none" stroke={c} strokeWidth="1.5" /><path d="M7 3.4A3.6 3.6 0 0 1 7 10.6Z" fill={c} /></svg>;
  if (type === 'triage') return <svg {...common}><circle cx="7" cy="7" r="6" fill={c} /><path d="M4.5 7h5M7.8 5.3L9.5 7 7.8 8.7" fill="none" stroke="var(--bg-surface)" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  return <svg {...common}><circle cx="7" cy="7" r="5.6" fill="none" stroke={c} strokeWidth="1.5" /></svg>;
}

// Linear's priority glyph: urgent badge, three signal bars, or the no-priority dashes
export function PriorityIcon({ value, size = 14 }: { value: number | null | undefined; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 14 14', role: 'img' as const };
  if (value === 1) return <svg {...common} aria-label="Urgent"><rect x="1" y="1" width="12" height="12" rx="3" fill="var(--linear-urgent)" /><path d="M7 4v3.6" stroke="var(--bg-surface)" strokeWidth="1.6" strokeLinecap="round" /><circle cx="7" cy="9.8" r="0.9" fill="var(--bg-surface)" /></svg>;
  if (value === 2 || value === 3 || value === 4) {
    const on = 5 - value; // high 3 bars, medium 2, low 1
    return (
      <svg {...common} aria-label={value === 2 ? 'High' : value === 3 ? 'Medium' : 'Low'}>
        {[0, 1, 2].map(i => <rect key={i} x={1.5 + i * 4} y={8 - i * 3} width="3" height={4.5 + i * 3} rx="0.8" fill={i < on ? 'var(--text-secondary)' : 'var(--line-strong)'} />)}
      </svg>
    );
  }
  return <svg {...common} aria-label="No priority">{[0, 1, 2].map(i => <rect key={i} x={1.5 + i * 4} y="6.2" width="3" height="1.6" rx="0.8" fill="var(--text-tertiary)" />)}</svg>;
}
