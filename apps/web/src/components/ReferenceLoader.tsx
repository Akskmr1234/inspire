import { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { useTranslation } from 'react-i18next';
import { DocumentSelect } from '@/components/DocumentSelect';
import { Field } from '@/components/Form';
import { IconDownload } from '@/components/icons';
import type { ReferenceOption } from '@/lib/loadFrom';
import { moneyAlways } from '@/lib/money';
import { useSession } from '@/stores/session';

/** A kind of document a new one can be loaded from: a quotation, an order, an invoice. */
export interface ReferenceSource {
  readonly key: string;
  readonly label: string;
  /** What it takes to read one: a kind this user may not see is not offered. */
  readonly right: string;
  /** The recent documents of this kind that answer what was typed, newest first. */
  readonly list: (search: string) => Promise<readonly ReferenceOption[]>;
}

/**
 * Loads a new document from one already entered, found by its number: an order into
 * its purchase, a quotation into its sale, an invoice into its return.
 */
export function ReferenceLoader({
  sources,
  onLoad,
  disabled = false,
  asField = false,
  className,
}: {
  readonly sources: readonly ReferenceSource[];
  /** Fills the new document from the one picked. */
  readonly onLoad: (sourceKey: string, id: string) => Promise<void>;
  readonly disabled?: boolean;
  /** As one field among the others - a caption over full-height boxes - not a strip. */
  readonly asField?: boolean;
  readonly className?: string;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const [sourceKey, setSourceKey] = useState(sources[0]?.key ?? '');
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const source = sources.find((candidate) => candidate.key === sourceKey) ?? sources[0];

  if (!source) return null;

  const kinds = sources.length > 1 && (
    <select
      aria-label={t('references.loadFrom')}
      value={source.key}
      disabled={disabled || loading}
      onChange={(event) => setSourceKey(event.target.value)}
      className={asField ? 'field-input w-auto shrink-0' : 'field-input-sm w-auto'}
    >
      {sources.map((candidate) => (
        <option key={candidate.key} value={candidate.key}>
          {candidate.label}
        </option>
      ))}
    </select>
  );

  const picker = (
    <DocumentSelect
      key={source.key}
      name={['reference-options', source.key]}
      value=""
      disabled={disabled || loading}
      onChange={(id) => {
        if (!id) return;
        setLoading(true);
        setProblem(null);
        onLoad(source.key, id)
          .catch((failure: unknown) =>
            setProblem(
              failure instanceof Error ? failure.message : t('references.loadFailed'),
            ),
          )
          .finally(() => setLoading(false));
      }}
      list={async (search) =>
        (await source.list(search)).map((option) => ({
          value: option.id,
          label: option.number,
          // The remark first and the party last: the end of the line is what is cut off
          // where it doesn't fit, and a name can lose its end where a total can't.
          detail: [
            option.remark ?? '',
            option.date,
            option.total === null ? '' : moneyAlways(option.total),
            option.party,
          ]
            .filter(Boolean)
            .join(' · '),
          ...(option.keywords ? { keywords: option.keywords } : {}),
        }))
      }
      size={asField ? 'default' : 'sm'}
      label={`${t('references.loadFrom')}: ${source.label}`}
      placeholder={
        sources.length > 1
          ? t('references.typeNumber')
          : `${source.label} · ${t('references.typeNumber')}`
      }
    />
  );

  if (asField) {
    return (
      <Field
        label={t('references.loadFrom')}
        className={className}
        error={problem ?? undefined}
      >
        <div className="flex gap-2">
          {kinds}
          <div className="min-w-0 flex-1">{picker}</div>
        </div>
      </Field>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-line bg-surface-2/40 px-2 py-1.5">
      <span className="text-xs font-semibold text-ink-muted">
        {t('references.loadFrom')}
      </span>
      {kinds}
      <div className="min-w-56 flex-1">{picker}</div>
      {problem && (
        <span className="text-xs text-red-600 dark:text-red-400">{problem}</span>
      )}
    </div>
  );
}

/**
 * Load from, as a button: the loader opens above it, for the bar along the foot of an
 * entry - out of the way of the fields until somebody wants it - and closes once the
 * document is filled.
 */
export function LoadFromButton({
  sources,
  onLoad,
  disabled = false,
}: {
  readonly sources: readonly ReferenceSource[];
  readonly onLoad: (sourceKey: string, id: string) => Promise<void>;
  readonly disabled?: boolean;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const can = useSession((state) => state.can);
  const [open, setOpen] = useState(false);
  const readable = sources.filter((source) => can(`${source.right}:view`));

  if (readable.length === 0) return null;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={t('references.loadFrom')}
          title={t('references.loadFrom')}
          className="btn-secondary px-3"
        >
          <IconDownload className="size-4" />
          <span className="hidden sm:inline">{t('references.loadFrom')}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="animate-pop z-50 w-[min(30rem,calc(100vw-1.5rem))] rounded-2xl border border-line bg-surface p-3 shadow-float outline-none"
        >
          <ReferenceLoader
            asField
            sources={readable}
            onLoad={async (sourceKey, id) => {
              await onLoad(sourceKey, id);
              setOpen(false);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
