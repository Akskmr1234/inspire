import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { SearchSelect, type SelectOption } from '@/components/SearchSelect';
import type { ApiError } from '@/lib/api';

/** How long typing has to pause before the server is asked. */
const PAUSE_MS = 250;

/**
 * A picker of documents, which a firm has too many of to list.
 *
 * It opens on the newest, and what is typed is looked for on the server as well, so last
 * year's invoice is found by its number as surely as this morning's.
 */
export function DocumentSelect({
  name,
  list,
  chosen,
  value,
  onChange,
  ...box
}: Omit<
  React.ComponentProps<typeof SearchSelect>,
  'options' | 'onSearch' | 'searching'
> & {
  /** What is listed - which kind of document, and whose - to keep its answers apart. */
  readonly name: readonly string[];
  /** The newest documents, or the newest that answer what was typed. */
  readonly list: (search: string) => Promise<readonly SelectOption[]>;
  /** The document in the box, read by itself: the list may not go back as far. */
  readonly chosen?: SelectOption | undefined;
}): React.JSX.Element {
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<SelectOption>();

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed), typed === '' ? 0 : PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const found = useQuery<readonly SelectOption[], ApiError>({
    queryKey: [...name, search],
    queryFn: () => list(search),
    enabled: box.disabled !== true,
    placeholderData: keepPreviousData,
    // Read again each time: what was billed a moment ago is not offered twice.
    staleTime: 0,
  });

  const listed = found.data ?? [];
  const current = [picked, chosen].find((option) => option?.value === value);

  return (
    <SearchSelect
      {...box}
      value={value}
      onChange={(id) => {
        setPicked(listed.find((option) => option.value === id));
        onChange(id);
      }}
      options={
        value !== '' && current && !listed.some((option) => option.value === value)
          ? [current, ...listed]
          : listed
      }
      onSearch={(next) => setTyped(next.trim())}
      searching={found.isFetching || typed !== search}
    />
  );
}
