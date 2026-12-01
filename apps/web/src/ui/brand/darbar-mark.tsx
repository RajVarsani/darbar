// the Darbar mark: an arcade, three pointed arches under one lintel (master: public/brand/darbar-mark.svg)
const D = 'M1 6H31V26H1Z M4 26L4 17A8.542 8.542 0 0 1 7.0 10.5A8.542 8.542 0 0 1 10 17L10 26Z M13 26L13 17A8.542 8.542 0 0 1 16.0 10.5A8.542 8.542 0 0 1 19 17L19 26Z M22 26L22 17A8.542 8.542 0 0 1 25.0 10.5A8.542 8.542 0 0 1 28 17L28 26Z';

export function DarbarMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path fill="currentColor" fillRule="evenodd" d={D} />
    </svg>
  );
}
