import type { PrintedFilter } from '@/lib/printedFilters';

/**
 * What the figures are of, under the title on paper: the filters in words, where the
 * screen has the boxes. Whatever the title's own line says already is not said again.
 */
export function PrintedScope({
  filters,
  said = '',
}: {
  readonly filters: readonly PrintedFilter[];
  readonly said?: string | undefined;
}): React.JSX.Element | null {
  const unsaid = filters.filter((filter) => !said.includes(filter.value));

  if (unsaid.length === 0) return null;

  return (
    <p className="print-only print-scope">
      {unsaid.map((filter, index) => (
        <span key={`${filter.label}-${String(index)}`}>
          {index > 0 && ' · '}
          {filter.label !== '' && `${filter.label}: `}
          <bdi className="font-semibold text-ink">{filter.value}</bdi>
        </span>
      ))}
    </p>
  );
}
