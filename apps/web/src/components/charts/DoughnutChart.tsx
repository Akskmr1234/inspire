import { useRef } from 'react';
import clsx from 'clsx';
import { stepWithKeys, usePickedMark } from '@/components/charts/ChartParts';

/** One slice: who or what it is, its share of the whole, and how it is written. */
export interface DoughnutSlice {
  readonly key: string;
  readonly label: string;
  /** What the slice is worth. Only a positive value is drawn; the rest are listed. */
  readonly value: number;
  /** The fill, as a CSS colour; the same one wherever this person appears. */
  readonly color: string;
  /** The value as it is written. */
  readonly figure: string;
  /** Quieter text under the name: a count of bills, a margin. */
  readonly detail?: string | null;
}

/** The ring's outer radius and its thickness, in pixels: thin enough to read as a ring. */
const SIZE = 168;
const THICKNESS = 26;

/** The surface-coloured gap between neighbouring slices. */
const GAP = 2;

/**
 * A share of a whole as a ring, with every slice named beside it.
 *
 * The legend carries each slice's name, share and figure in text, so nothing hangs on
 * the colour or on finding the right arc; the ring shows the proportions at a glance.
 * Pointing at a slice or its legend row - or stepping through them with the arrow keys
 * - fades the others and writes that slice's share in the middle, where the whole sits
 * otherwise. A slice that came out negative - a loss, among profits - is no part of a
 * whole and is not drawn, but it is still listed, figure and all.
 */
export function DoughnutChart({
  label,
  slices,
  total,
  totalNote,
}: {
  /** What the chart shows, for assistive technology. */
  readonly label: string;
  readonly slices: readonly DoughnutSlice[];
  /** The whole, as it is written in the middle. */
  readonly total: string;
  readonly totalNote: string;
}): React.JSX.Element {
  const chart = useRef<HTMLDivElement>(null);
  const { active, setActive, letGo } = usePickedMark(chart);
  const drawn = slices.map((slice) => Math.max(0, slice.value));
  const whole = drawn.reduce((sum, value) => sum + value, 0);
  const shareOf = (index: number): number | null =>
    whole > 0 && (slices[index]?.value ?? -1) >= 0 ? (drawn[index] ?? 0) / whole : null;
  const percent = (share: number | null): string =>
    share === null
      ? '—'
      : share.toLocaleString(undefined, { style: 'percent', maximumFractionDigits: 1 });

  const radius = SIZE / 2;
  const inner = radius - THICKNESS;
  const arcs: { readonly index: number; readonly path: string }[] = [];
  let start = 0;

  drawn.forEach((value, index) => {
    if (value <= 0 || whole <= 0) return;

    const sweep = (value / whole) * Math.PI * 2;
    arcs.push({ index, path: arcPath(radius, inner, start, start + sweep) });
    start += sweep;
  });

  const shown = active !== null ? slices[active] : undefined;

  return (
    // Side by side only where the card is wide enough for the names beside the ring;
    // in a narrow card the list goes under it at full width, so no name is cut short.
    <div ref={chart} className="@container">
      <div className="flex flex-col items-center gap-4 @md:flex-row @md:items-start">
        <div className="relative shrink-0" style={{ width: SIZE, height: SIZE }}>
          <svg
            role="img"
            aria-label={label}
            tabIndex={0}
            width={SIZE}
            height={SIZE}
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            className="rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500"
            onKeyDown={(event) => stepWithKeys(event, active, slices.length, setActive)}
            onBlur={() => setActive(null)}
            {...letGo}
          >
            {whole <= 0 ? (
              <circle
                cx={radius}
                cy={radius}
                r={radius - THICKNESS / 2}
                fill="none"
                strokeWidth={THICKNESS}
                className="stroke-chart-track"
              />
            ) : (
              arcs.map((arc) => (
                <path
                  key={slices[arc.index]?.key ?? arc.index}
                  d={arc.path}
                  fill={slices[arc.index]?.color}
                  // A ring of the card's own surface round every slice: the gap that
                  // keeps two neighbours apart, whatever their colours.
                  stroke="var(--app-surface)"
                  strokeWidth={arcs.length > 1 ? GAP : 0}
                  strokeLinejoin="round"
                  opacity={active === null || active === arc.index ? 1 : 0.3}
                  className="cursor-pointer transition-opacity duration-150"
                  onPointerEnter={() => setActive(arc.index)}
                />
              ))
            )}
          </svg>
          {/* The whole, or the slice pointed at, in the hole: text, not part of the picture. */}
          <div
            aria-live="polite"
            className="pointer-events-none absolute inset-0 grid place-content-center px-8 text-center"
          >
            {shown ? (
              <>
                <span className="text-lg font-semibold tabular-nums text-ink">
                  {percent(shareOf(active ?? 0))}
                </span>
                <span className="mt-0.5 line-clamp-2 text-xs text-ink-muted">
                  {shown.label}
                </span>
              </>
            ) : (
              <>
                <span className="text-sm font-semibold tabular-nums text-ink">
                  {total}
                </span>
                <span className="mt-0.5 text-xs text-ink-muted">{totalNote}</span>
              </>
            )}
          </div>
        </div>

        <ul className="w-full min-w-0 flex-1 space-y-1">
          {slices.map((slice, index) => (
            <li
              key={slice.key}
              onPointerEnter={() => setActive(index)}
              // Again once pressed: the press takes the ring's focus, and with it the pick.
              onClick={() => setActive(index)}
              {...letGo}
              className={clsx(
                'flex items-center gap-2 rounded-md px-2 py-1 text-sm transition-colors',
                active === index && 'bg-surface-2',
              )}
            >
              <span
                aria-hidden="true"
                className="size-2.5 shrink-0 rounded-[3px]"
                style={{
                  backgroundColor: slice.value > 0 ? slice.color : 'transparent',
                  boxShadow:
                    slice.value > 0 ? undefined : `inset 0 0 0 1.5px ${slice.color}`,
                }}
              />
              <span className="min-w-0 flex-1">
                <span dir="auto" className="block truncate text-ink">
                  {slice.label}
                </span>
                {slice.detail && (
                  <span className="block truncate text-xs text-ink-subtle">
                    {slice.detail}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-end">
                <span className="block font-semibold tabular-nums text-ink">
                  {percent(shareOf(index))}
                </span>
                <span className="block text-xs tabular-nums text-ink-muted">
                  {slice.figure}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * One slice of a ring, from one angle to another clockwise from twelve o'clock. A
 * slice that is the whole ring is drawn as two halves, since an arc cannot start and
 * end at the same point.
 */
export function arcPath(outer: number, inner: number, from: number, to: number): string {
  const sweep = to - from;

  if (sweep >= Math.PI * 2 - 1e-6) {
    const middle = from + Math.PI;
    return `${arcPath(outer, inner, from, middle)}${arcPath(outer, inner, middle, to)}`;
  }

  const point = (r: number, angle: number): string => {
    const x = outer + r * Math.sin(angle);
    const y = outer - r * Math.cos(angle);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  };
  const large = sweep > Math.PI ? 1 : 0;

  return (
    `M${point(outer, from)}` +
    `A${outer},${outer} 0 ${large} 1 ${point(outer, to)}` +
    `L${point(inner, to)}` +
    `A${inner},${inner} 0 ${large} 0 ${point(inner, from)}Z`
  );
}
