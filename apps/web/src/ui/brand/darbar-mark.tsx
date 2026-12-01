// the Darbar mark: a hall tile with a Mughal cusped doorway cut out (master: public/brand/darbar-mark.svg)
const D = 'M9 2h14a7 7 0 0 1 7 7v14a7 7 0 0 1-7 7H9a7 7 0 0 1-7-7V9a7 7 0 0 1 7-7Z M10 30 L10.00 15.50 A2.28 2.28 0 0 1 10.74 11.78 A2.28 2.28 0 0 1 12.85 8.62 A4.56 4.56 0 0 1 16.00 6.50 A4.56 4.56 0 0 1 19.15 8.62 A2.28 2.28 0 0 1 21.26 11.78 A2.28 2.28 0 0 1 22.00 15.50 L22 30 Z';

export function DarbarMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path fill="currentColor" fillRule="evenodd" d={D} />
    </svg>
  );
}
