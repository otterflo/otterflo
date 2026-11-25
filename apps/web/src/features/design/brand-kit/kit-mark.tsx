/*
 * The brand kit's mark (W107, W111): a leaf-shaped shield, drawn in the current text color. It
 * marks the kit chip, "Every agent reads this", the kit folder and the inspector's kit section.
 */
export function KitMark({ className, strokeWidth = 2 }: { className?: string; strokeWidth?: number }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round">
      <path d="M12 21C12 21 4 15 4 9C4 5 7.5 3 12 3C16.5 3 20 5 20 9C20 15 12 21 12 21Z" />
      <path d="M12 7V17" />
    </svg>
  );
}
