import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { IconCheck, IconMoon, IconSun } from '@/components/icons';
import { SettingsCard } from '@/components/settings/SettingsSections';
import type { ApiError } from '@/lib/api';
import { listBranches, type BranchSummary } from '@/lib/branches';
import {
  ACCENTS,
  DEFAULT_SIDEBAR,
  accentRamp,
  fetchFirmThemes,
  fetchMyTheme,
  isAccent,
  isEmptyChoice,
  layer,
  previewVariables,
  saveFirmThemes,
  type FirmThemes,
  type TextSize,
  type ThemeChoice,
  type SidebarStyle,
  type ThemeMode,
} from '@/lib/themes';
import { listRoles, type RoleSummary } from '@/lib/users';
import { useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';

/** Which level is being edited: the firm, one branch or one role. */
type Level =
  | { readonly kind: 'firm' }
  | { readonly kind: 'branch'; readonly id: string }
  | { readonly kind: 'role'; readonly id: string };

const NO_THEMES: FirmThemes = { firm: {}, branches: [], roles: [] };

/** How long after the last change the themes are saved. */
const SAVE_AFTER_MS = 500;

/**
 * The Themes tab: a colour, light or dark and a text size for the firm, for each of its
 * branches and for each role.
 *
 * Saved as each choice is made, as the rest of the settings are. Whoever made the change
 * sees it straight away if it is theirs - their branch's or their role's - since their own
 * theme is read again once it is saved.
 */
export function ThemeSettings(): React.JSX.Element {
  const { t } = useTranslation();
  const can = useSession((state) => state.can);
  const editable = can('platform:setting:edit');

  const stored = useQuery<FirmThemes, ApiError>({
    queryKey: ['firm-themes'],
    queryFn: fetchFirmThemes,
  });
  const branches = useQuery<readonly BranchSummary[], ApiError>({
    queryKey: ['theme-branches'],
    queryFn: listBranches,
  });
  const roles = useQuery<readonly RoleSummary[], ApiError>({
    queryKey: ['theme-roles'],
    queryFn: listRoles,
  });

  const [draft, setDraft] = useState<FirmThemes | null>(null);
  const [level, setLevel] = useState<Level>({ kind: 'firm' });
  const timer = useRef<number | undefined>(undefined);

  // The firm's light or dark from before there were themes stands as the firm's mode
  // until somebody chooses here, so the screen shows what everybody actually sees.
  const legacyMode = useSettings((state) => state.firmTheme);

  useEffect(() => {
    if (draft !== null || !stored.data) return;

    const firm = stored.data.firm ?? {};
    setDraft({
      firm: firm.mode || legacyMode === '' ? firm : { ...firm, mode: legacyMode },
      branches: stored.data.branches ?? [],
      roles: stored.data.roles ?? [],
    });
  }, [draft, stored.data, legacyMode]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const save = useMutation<void, ApiError, FirmThemes>({
    mutationFn: saveFirmThemes,
    onSuccess: (_, saved) => {
      // Kept where the firm's light or dark used to live, too, so nothing that still
      // reads it from there disagrees.
      const mode = saved.firm?.mode;
      const legacy = mode === 'light' || mode === 'dark' ? mode : '';
      if (useSettings.getState().firmTheme !== legacy) {
        useSettings.getState().update({ firmTheme: legacy });
      }

      void fetchMyTheme()
        .then((theme) => useSession.getState().applyAssignedTheme(theme))
        .catch(() => undefined);
    },
  });

  const themes = draft ?? NO_THEMES;

  const change = (next: FirmThemes): void => {
    setDraft(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => save.mutate(next), SAVE_AFTER_MS);
  };

  const choiceOf = (target: Level): ThemeChoice => {
    if (target.kind === 'firm') return themes.firm ?? {};
    if (target.kind === 'branch') {
      return themes.branches?.find((entry) => entry.branchId === target.id)?.theme ?? {};
    }
    return themes.roles?.find((entry) => entry.roleId === target.id)?.theme ?? {};
  };

  const setChoice = (target: Level, choice: ThemeChoice): void => {
    if (target.kind === 'firm') {
      change({ ...themes, firm: choice });
      return;
    }

    if (target.kind === 'branch') {
      const others = (themes.branches ?? []).filter(
        (entry) => entry.branchId !== target.id,
      );
      change({
        ...themes,
        branches: isEmptyChoice(choice)
          ? others
          : [...others, { branchId: target.id, theme: choice }],
      });
      return;
    }

    const others = (themes.roles ?? []).filter((entry) => entry.roleId !== target.id);
    change({
      ...themes,
      roles: isEmptyChoice(choice)
        ? others
        : [...others, { roleId: target.id, theme: choice }],
    });
  };

  const levelName = (target: Level): string => {
    if (target.kind === 'firm') return t('themes.firm');
    if (target.kind === 'branch') {
      return branches.data?.find((branch) => branch.branchId === target.id)?.name ?? '';
    }
    return roles.data?.find((role) => role.roleId === target.id)?.name ?? '';
  };

  const choice = choiceOf(level);
  const firm = themes.firm ?? {};
  const shown = level.kind === 'firm' ? choice : layer(choice, firm);

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-muted">{t('themes.intro')}</p>

      {!editable && <p className="alert-warn text-sm">{t('themes.readOnly')}</p>}
      {stored.isError && <p className="alert-error text-sm">{stored.error.message}</p>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <SettingsCard title={t('themes.levels')}>
          <nav aria-label={t('themes.levels')} className="-mx-1 space-y-4">
            <LevelButton
              name={t('themes.firm')}
              hint={t('themes.firmHint')}
              choice={firm}
              selected={level.kind === 'firm'}
              onSelect={() => setLevel({ kind: 'firm' })}
              emptyLabel={t('themes.appDefault')}
            />

            <LevelGroup
              title={t('themes.branches')}
              failed={branches.isError ? t('themes.noBranches') : null}
            >
              {branches.data?.map((branch) => (
                <LevelButton
                  key={branch.branchId}
                  name={branch.name}
                  hint={branch.code}
                  choice={choiceOf({ kind: 'branch', id: branch.branchId })}
                  selected={level.kind === 'branch' && level.id === branch.branchId}
                  onSelect={() => setLevel({ kind: 'branch', id: branch.branchId })}
                  emptyLabel={t('themes.sameAsFirm')}
                />
              ))}
            </LevelGroup>

            <LevelGroup
              title={t('themes.roles')}
              failed={roles.isError ? t('themes.noRoles') : null}
            >
              {roles.data?.map((role) => (
                <LevelButton
                  key={role.roleId}
                  name={role.name}
                  choice={choiceOf({ kind: 'role', id: role.roleId })}
                  selected={level.kind === 'role' && level.id === role.roleId}
                  onSelect={() => setLevel({ kind: 'role', id: role.roleId })}
                  emptyLabel={t('themes.sameAsFirm')}
                />
              ))}
            </LevelGroup>
          </nav>
        </SettingsCard>

        <SettingsCard title={t('themes.editing', { name: levelName(level) })}>
          <ThemeEditor
            choice={choice}
            isFirm={level.kind === 'firm'}
            disabled={!editable || draft === null}
            onChange={(next) => setChoice(level, next)}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <SaveState
              pending={save.isPending}
              error={save.error}
              saved={save.isSuccess}
            />
            {level.kind !== 'firm' && !isEmptyChoice(choice) && editable && (
              <button
                type="button"
                className="btn-ghost text-sm"
                onClick={() => setChoice(level, {})}
              >
                {t('themes.clear')}
              </button>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-ink">{t('themes.preview')}</h3>
            {level.kind !== 'firm' && (
              <p className="text-xs text-ink-muted">{t('themes.previewOver')}</p>
            )}
            <ThemePreview choice={shown} />
          </div>
        </SettingsCard>
      </div>
    </div>
  );
}

function SaveState({
  pending,
  error,
  saved,
}: {
  readonly pending: boolean;
  readonly error: ApiError | null;
  readonly saved: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();

  if (pending)
    return <span className="text-xs text-ink-muted">{t('themes.saving')}</span>;
  if (error) {
    return (
      <span className="text-xs text-red-600 dark:text-red-400">
        {t('themes.failed', { error: error.message })}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1 text-xs text-ink-muted" aria-live="polite">
      {saved && (
        <>
          <IconCheck className="size-3.5 text-emerald-600" />
          {t('themes.saved')}
        </>
      )}
    </span>
  );
}

function LevelGroup({
  title,
  failed,
  children,
}: {
  readonly title: string;
  readonly failed: string | null;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="space-y-1">
      <h3 className="px-1 text-xs font-semibold tracking-wide text-ink-subtle uppercase">
        {title}
      </h3>
      {failed ? <p className="px-1 text-xs text-ink-muted">{failed}</p> : children}
    </div>
  );
}

/** One level in the list, with what it chose at a glance. */
function LevelButton({
  name,
  hint,
  choice,
  selected,
  onSelect,
  emptyLabel,
}: {
  readonly name: string;
  readonly hint?: string;
  readonly choice: ThemeChoice;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly emptyLabel: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const summary = [
    choice.mode ? t(`themes.${choice.mode}`) : null,
    choice.textSize ? t(`themes.${choice.textSize}`) : null,
    choice.sidebar ? t(`themes.sidebarShort.${choice.sidebar}`) : null,
  ].filter(Boolean);

  return (
    <button
      type="button"
      onClick={onSelect}
      title={hint}
      aria-current={selected ? 'true' : undefined}
      className={clsx(
        'flex w-full items-center gap-3 rounded-lg px-2 py-2 text-start transition',
        selected ? 'bg-brand-500/10 ring-1 ring-brand-600' : 'hover:bg-surface-2',
      )}
    >
      <Swatch accent={choice.accent ?? null} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">{name}</span>
        <span className="block truncate text-xs text-ink-muted">
          {isEmptyChoice(choice)
            ? emptyLabel
            : [choice.accent ? accentLabel(choice.accent, t) : null, ...summary]
                .filter(Boolean)
                .join(' · ')}
        </span>
      </span>
    </button>
  );
}

function accentLabel(accent: string, t: (key: string) => string): string {
  return accent.startsWith('#') ? accent.toUpperCase() : t(`themes.accents.${accent}`);
}

/** A round sample of an accent; dashed where the level leaves it to the one below. */
function Swatch({
  accent,
  size = 'size-5',
}: {
  readonly accent: string | null;
  readonly size?: string;
}): React.JSX.Element {
  if (accent === null || !isAccent(accent)) {
    return (
      <span
        aria-hidden="true"
        className={clsx(
          size,
          'shrink-0 rounded-full border-2 border-dashed border-line-strong',
        )}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={clsx(size, 'shrink-0 rounded-full ring-1 ring-black/10')}
      style={{ background: accentRamp(accent)[6] }}
    />
  );
}

/** The three choices of one level. */
function ThemeEditor({
  choice,
  isFirm,
  disabled,
  onChange,
}: {
  readonly choice: ThemeChoice;
  readonly isFirm: boolean;
  readonly disabled: boolean;
  readonly onChange: (next: ThemeChoice) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const inherit = isFirm ? t('themes.appDefault') : t('themes.inherit');
  const custom = choice.accent?.startsWith('#') ? choice.accent : null;

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2" disabled={disabled}>
        <legend className="text-sm font-medium text-ink">{t('themes.mode')}</legend>
        <Segments<ThemeMode>
          value={choice.mode ?? null}
          inherit={inherit}
          options={[
            [
              'light',
              t('themes.light'),
              <IconSun key="sun" className="size-4 text-amber-500" />,
            ],
            [
              'dark',
              t('themes.dark'),
              <IconMoon key="moon" className="size-4 text-indigo-400" />,
            ],
            ['system', t('themes.system'), null],
          ]}
          onChange={(mode) => onChange({ ...choice, mode })}
        />
      </fieldset>

      <fieldset className="space-y-2" disabled={disabled}>
        <legend className="text-sm font-medium text-ink">{t('themes.accent')}</legend>
        <div className="flex flex-wrap items-center gap-2">
          <AccentButton
            label={inherit}
            plain
            selected={!choice.accent}
            onClick={() => onChange({ ...choice, accent: null })}
          >
            <Swatch accent={null} size="size-7" />
          </AccentButton>
          {ACCENTS.map((preset) => (
            <AccentButton
              key={preset.id}
              label={t(`themes.accents.${preset.id}`)}
              selected={choice.accent === preset.id}
              onClick={() => onChange({ ...choice, accent: preset.id })}
            >
              <Swatch accent={preset.id} size="size-7" />
            </AccentButton>
          ))}
          <label
            className={clsx(
              'flex cursor-pointer items-center gap-2 rounded-full border px-2 py-1 text-xs font-medium',
              custom
                ? 'border-brand-600 ring-2 ring-brand-500/40'
                : 'border-line hover:border-line-strong',
            )}
            title={t('themes.custom')}
          >
            <input
              type="color"
              value={custom ?? '#4f46e5'}
              onChange={(event) =>
                onChange({ ...choice, accent: event.target.value.toLowerCase() })
              }
              className="size-6 cursor-pointer rounded-full border-0 bg-transparent p-0"
              aria-label={t('themes.custom')}
            />
            <span className="text-ink">
              {custom ? custom.toUpperCase() : t('themes.custom')}
            </span>
          </label>
        </div>
      </fieldset>

      <fieldset className="space-y-2" disabled={disabled}>
        <legend className="text-sm font-medium text-ink">{t('themes.textSize')}</legend>
        <Segments<TextSize>
          value={choice.textSize ?? null}
          inherit={inherit}
          options={[
            [
              'xsmall',
              t('themes.xsmall'),
              <span key="xs" aria-hidden="true" className="text-[0.625rem] font-semibold">
                A
              </span>,
            ],
            [
              'small',
              t('themes.small'),
              <span key="s" aria-hidden="true" className="text-xs font-semibold">
                A
              </span>,
            ],
            [
              'normal',
              t('themes.normal'),
              <span key="n" aria-hidden="true" className="text-sm font-semibold">
                A
              </span>,
            ],
            [
              'large',
              t('themes.large'),
              <span key="l" aria-hidden="true" className="text-base font-semibold">
                A
              </span>,
            ],
          ]}
          onChange={(textSize) => onChange({ ...choice, textSize })}
        />
      </fieldset>

      <fieldset className="space-y-2" disabled={disabled}>
        <legend className="text-sm font-medium text-ink">{t('themes.sidebar')}</legend>
        <Segments<SidebarStyle>
          value={choice.sidebar ?? null}
          inherit={inherit}
          options={[
            ['dark', t('themes.sidebarDark'), <SidebarSample key="d" style="dark" />],
            ['plain', t('themes.sidebarPlain'), <SidebarSample key="p" style="plain" />],
            [
              'tinted',
              t('themes.sidebarTinted'),
              <SidebarSample key="t" style="tinted" />,
            ],
            ['solid', t('themes.sidebarSolid'), <SidebarSample key="s" style="solid" />],
          ]}
          onChange={(sidebar) => onChange({ ...choice, sidebar })}
        />
      </fieldset>
    </div>
  );
}

function AccentButton({
  label,
  plain = false,
  selected,
  onClick,
  children,
}: {
  readonly label: string;
  /** Marked by its ring alone: a white tick would not show on it. */
  readonly plain?: boolean;
  readonly selected: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={selected}
      onClick={onClick}
      className={clsx(
        'relative grid place-items-center rounded-full p-0.5 transition',
        selected
          ? 'ring-2 ring-brand-600 ring-offset-2 ring-offset-surface'
          : 'hover:scale-110',
      )}
    >
      {children}
      {selected && !plain && (
        <IconCheck className="absolute size-3.5 text-white drop-shadow" />
      )}
    </button>
  );
}

/** A row of choices with the level below's as the first. */
function Segments<TValue extends string>({
  value,
  inherit,
  options,
  onChange,
}: {
  readonly value: TValue | null;
  readonly inherit: string;
  readonly options: readonly (readonly [TValue, string, React.ReactNode])[];
  readonly onChange: (next: TValue | null) => void;
}): React.JSX.Element {
  const all: readonly (readonly [TValue | null, string, React.ReactNode])[] = [
    [null, inherit, null],
    ...options,
  ];

  return (
    <div className="flex flex-wrap gap-2">
      {all.map(([option, label, icon]) => (
        <button
          key={option ?? 'inherit'}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={clsx(
            'flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition disabled:opacity-60',
            value === option
              ? 'border-brand-600 bg-brand-500/10 text-brand-700 ring-1 ring-brand-600 dark:text-brand-300'
              : option === null
                ? 'border-dashed border-line-strong bg-surface text-ink-muted hover:bg-surface-2'
                : 'border-line bg-surface text-ink hover:bg-surface-2',
          )}
        >
          {icon}
          {label}
        </button>
      ))}
    </div>
  );
}

/** A thumbnail of a side menu colouring, in the colours on the page now. */
function SidebarSample({ style }: { readonly style: SidebarStyle }): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={clsx(
        'flex h-4 w-6 overflow-hidden rounded-sm border border-line',
        style === 'plain' && 'bg-surface',
      )}
    >
      <span
        className={clsx(
          'w-2 border-e border-line',
          style === 'plain' && 'bg-surface-2',
          style === 'tinted' && 'bg-brand-100',
          style === 'solid' && 'bg-brand-800',
          style === 'dark' && 'bg-slate-800',
        )}
      />
      <span className="flex-1 bg-surface" />
    </span>
  );
}

const PREVIEW_ZOOM: Readonly<Record<TextSize, number>> = {
  xsmall: 0.875,
  small: 0.9375,
  normal: 1,
  large: 1.125,
};

/** A small screen drawn in a theme: the bar, the menu, a document and its buttons. */
function ThemePreview({ choice }: { readonly choice: ThemeChoice }): React.JSX.Element {
  const { t } = useTranslation();
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const dark = choice.mode === 'dark' || (choice.mode === 'system' && prefersDark);
  const style = useMemo(
    () =>
      ({
        ...previewVariables(choice.accent ?? null, dark),
        zoom: PREVIEW_ZOOM[choice.textSize ?? 'normal'],
      }) as React.CSSProperties,
    [choice.accent, choice.textSize, dark],
  );

  return (
    <div
      className={clsx(
        'overflow-hidden rounded-xl border border-line bg-canvas text-ink',
        dark && 'dark',
      )}
      style={style}
      aria-hidden="true"
    >
      <div className="flex items-center gap-2 border-b border-line bg-surface px-3 py-2">
        <span className="size-5 rounded-md bg-brand-600" />
        <span className="text-sm font-semibold text-ink">{t('themes.sampleTitle')}</span>
        <span className="ms-auto h-2 w-16 rounded bg-surface-3" />
      </div>
      <div className="flex">
        <div
          className="app-sidebar hidden w-28 shrink-0 space-y-1 border-e border-line bg-surface p-2 sm:block"
          data-sidebar={choice.sidebar ?? DEFAULT_SIDEBAR}
        >
          <span className="nav-link nav-link-active px-2 py-1 text-xs">
            {t('themes.sampleMenu')}
          </span>
          <span className="nav-link px-2 py-1 text-xs">{t('themes.sampleOther')}</span>
        </div>
        <div className="min-w-0 flex-1 space-y-3 p-3">
          <div className="rounded-lg border border-line bg-surface p-3">
            <p className="text-sm font-medium text-ink">{t('themes.sampleText')}</p>
            <p className="mt-1 text-xs text-brand-600 underline dark:text-brand-300">
              {t('themes.sampleLink')}
            </p>
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2">
              <span className="text-xs text-ink-muted">{t('themes.sampleTotal')}</span>
              <span className="text-sm font-semibold text-ink tabular-nums">
                1,250.00
              </span>
            </div>
          </div>
          <div className="flex gap-2">
            <span className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">
              {t('themes.sampleButton')}
            </span>
            <span className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink">
              {t('common.cancel')}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
