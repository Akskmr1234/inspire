import { useTranslation } from 'react-i18next';

/**
 * A date as the documents carry it, with its time if it has one; the brackets keep it when
 * the text is split by it.
 */
const DATE = /(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)/;

/**
 * Text with each date in it set apart from the words around it.
 *
 * After an Arabic word a date's hyphens no longer hold it together, and it was drawn back
 * to front: 22-12-2026 where the document says 2026-12-22. Left to right there is nothing
 * to mend, so the text is given back as it came.
 */
export function Dated({ children }: { readonly children: string }): React.JSX.Element {
  const { i18n } = useTranslation();

  if (i18n.dir() !== 'rtl' || !DATE.test(children)) return <>{children}</>;

  return (
    <>
      {children
        .split(DATE)
        .map((part, index) =>
          index % 2 === 1 ? <bdi key={`${part}-${String(index)}`}>{part}</bdi> : part,
        )}
    </>
  );
}
