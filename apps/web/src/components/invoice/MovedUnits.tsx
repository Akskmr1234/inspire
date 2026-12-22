import { useTranslation } from 'react-i18next';

/**
 * The batch and the units of a line whose goods have already moved on a note.
 *
 * Read rather than chosen: the note says what went out or came in, and its bill can only
 * repeat it.
 */
export function MovedUnits({
  batchNumber,
  expiresOn,
  serialNumbers,
}: {
  readonly batchNumber: string;
  readonly expiresOn: string;
  readonly serialNumbers: readonly string[];
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-ink-muted">
      {batchNumber !== '' && (
        <span>
          {t('stock.batch')}{' '}
          <span className="font-mono font-medium text-ink">{batchNumber}</span>
        </span>
      )}
      {expiresOn !== '' && (
        <span>
          {t('stock.expiresOn')}{' '}
          <span className="font-medium tabular-nums text-ink">{expiresOn}</span>
        </span>
      )}
      {serialNumbers.length > 0 && (
        <span className="flex flex-wrap items-center gap-1.5">
          {t('sales.serials')}
          {serialNumbers.map((number) => (
            <span
              key={number}
              className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[11px] text-ink"
            >
              {number}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}
