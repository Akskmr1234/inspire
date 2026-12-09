/** The frame every icon is drawn in: a 24-unit grid, stroked, round-jointed, decorative. */
export function Svg({
  className,
  children,
}: {
  readonly className?: string | undefined;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      // Decorative: every icon in this application sits beside its own label, so
      // announcing it again would just make a screen reader say everything twice.
      aria-hidden="true"
      focusable="false"
      className={className ?? 'size-[18px] shrink-0'}
    >
      {children}
    </svg>
  );
}
