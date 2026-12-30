import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { LEAST_UPLOAD, MOST_UPLOAD, readUploadSize } from '@/lib/uploads';
import { UPLOAD_PLACES, useSettings } from '@/stores/settings';

/** The largest file each module takes: one size for them all, and any that differ. */
export function UploadSizes(): React.JSX.Element {
  const { t } = useTranslation();
  const every = useSettings((state) => state.maxUploadSize);
  const own = useSettings((state) => state.maxUploadSizeFor);
  const update = useSettings((state) => state.update);

  return (
    <ul className="space-y-1.5">
      <SizeBox
        label={t('uploads.everyModule')}
        size={every}
        onChange={(size) => update({ maxUploadSize: size ?? every })}
      />
      {UPLOAD_PLACES.map((place) => (
        <SizeBox
          key={place}
          label={t(`uploads.places.${place}`)}
          size={own[place] ?? null}
          otherwise={every}
          onChange={(size) => {
            const { [place]: _replaced, ...others } = own;
            update({
              maxUploadSizeFor: size === null ? others : { ...others, [place]: size },
            });
          }}
        />
      ))}
    </ul>
  );
}

/**
 * One size, kept when the box is left rather than at every digit: 100 goes by way of 1,
 * and 0.5 by way of 0, neither of which anybody chose.
 */
function SizeBox({
  label,
  size,
  otherwise,
  onChange,
}: {
  readonly label: string;
  /** Null for one that is the same as every module's. */
  readonly size: number | null;
  /** The size that goes while the box is empty; without one it cannot be. */
  readonly otherwise?: number;
  readonly onChange: (size: number | null) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);

  const keep = (): void => {
    if (typed === null) return;

    const chosen = readUploadSize(typed);

    if (typed !== '' && chosen === null) {
      setWrong(true);
      return;
    }

    setTyped(null);
    if (chosen !== size && (chosen !== null || otherwise !== undefined)) onChange(chosen);
  };

  return (
    <li>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="min-w-0 text-sm text-ink">
          {label}
        </label>
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-ink-muted">
          <input
            id={id}
            inputMode="decimal"
            autoComplete="off"
            value={typed ?? (size === null ? '' : String(size))}
            placeholder={
              otherwise === undefined ? '' : t('uploads.same', { size: otherwise })
            }
            aria-invalid={wrong || undefined}
            aria-describedby={wrong ? `${id}-wrong` : undefined}
            onChange={(event) => {
              setTyped(event.target.value.replace(',', '.').replace(/[^0-9.]/g, ''));
              setWrong(false);
            }}
            onBlur={keep}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
            className={clsx(
              'field-input-sm w-28 text-end tabular-nums',
              wrong && 'field-invalid',
            )}
          />
          {t('uploads.unit')}
        </span>
      </div>
      {wrong && (
        <p id={`${id}-wrong`} className="field-message-error text-end">
          {t('uploads.outOfRange', { least: LEAST_UPLOAD, most: MOST_UPLOAD })}
        </p>
      )}
    </li>
  );
}
