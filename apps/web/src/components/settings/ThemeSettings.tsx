import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  IconCheck,
  IconCopy,
  IconImage,
  IconLink,
  IconMoon,
  IconSun,
  IconTrash,
  IconUpload,
} from '@/components/icons';
import { CheckField } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { SettingsCard } from '@/components/settings/SettingsSections';
import { currentFirmId, type ApiError } from '@/lib/api';
import {
  LogoError,
  fetchLoginBranding,
  isLogo,
  prepareLogo,
  signInLink,
  type LoginBranding,
} from '@/lib/branding';
import { listBranches, type BranchSummary } from '@/lib/branches';
import { listMyFirms, type FirmSummary } from '@/lib/firms';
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
import { useUploadLimit } from '@/lib/uploads';
import { listRoles, type RoleSummary } from '@/lib/users';
import { useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';

/** Which level is being edited: the firm, one branch or one role. */
type Level =
  | { readonly kind: 'firm' }
  | { readonly kind: 'branch'; readonly id: string }
  | { readonly kind: 'role'; readonly id: string };

const NO_THEMES: FirmThemes = { firm: {}, branches: [], roles: [], logo: null };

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
  const seesBranches = can('platform:branch:view') || can('platform:user:view');
  const seesRoles = can('platform:role:view') || can('platform:user:view');

  const stored = useQuery<FirmThemes, ApiError>({
    queryKey: ['firm-themes'],
    queryFn: fetchFirmThemes,
  });
  const branches = useQuery<readonly BranchSummary[], ApiError>({
    queryKey: ['theme-branches'],
    queryFn: listBranches,
    enabled: seesBranches,
  });
  const roles = useQuery<readonly RoleSummary[], ApiError>({
    queryKey: ['theme-roles'],
    queryFn: listRoles,
    enabled: seesRoles,
  });

  const [draft, setDraft] = useState<FirmThemes | null>(null);
  const [level, setLevel] = useState<Level>({ kind: 'firm' });
  const timer = useRef<number | undefined>(undefined);
  /** What was chosen last, until it is sent. */
  const waiting = useRef<FirmThemes | null>(null);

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
      logo: stored.data.logo ?? null,
    });
  }, [draft, stored.data, legacyMode]);

  const queryClient = useQueryClient();
  const save = useMutation<void, ApiError, FirmThemes>({
    mutationFn: saveFirmThemes,
    onSuccess: (_, saved) => {
      // The sign-in page's look is read again, so it shows the logo and colour just saved.
      void queryClient.invalidateQueries({ queryKey: ['login-branding'] });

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

  const { mutate } = save;
  const send = useCallback((): void => {
    window.clearTimeout(timer.current);
    if (waiting.current) mutate(waiting.current);
    waiting.current = null;
  }, [mutate]);

  // A choice made just before leaving the tab is sent on the way out.
  useEffect(() => send, [send]);

  const themes = draft ?? NO_THEMES;

  const change = (next: FirmThemes): void => {
    setDraft(next);
    waiting.current = next;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(send, SAVE_AFTER_MS);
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
      {stored.isError && <LoadFailed query={stored} />}

      <LogoAndSignIn
        logo={themes.logo ?? null}
        accent={firm.accent ?? null}
        disabled={!editable || draft === null}
        onChange={(logo) => change({ ...themes, logo })}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <SettingsCard title={t('themes.levels')} right={null}>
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
              failed={!seesBranches || branches.isError ? t('themes.noBranches') : null}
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
              failed={!seesRoles || roles.isError ? t('themes.noRoles') : null}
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

        <SettingsCard
          title={t('themes.editing', { name: levelName(level) })}
          right={null}
        >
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
            <ThemePreview choice={shown} logo={themes.logo ?? null} />
          </div>
        </SettingsCard>
      </div>
    </div>
  );
}

/**
 * The firm's logo - in the menu and on the sign-in page - and the link to the company's
 * own sign-in page, which opens in its logo and colours with its code filled in.
 */
function LogoAndSignIn({
  logo,
  accent,
  disabled,
  onChange,
}: {
  readonly logo: string | null;
  /** The firm's colour, for the look of its sign-in page. */
  readonly accent: string | null;
  readonly disabled: boolean;
  readonly onChange: (logo: string | null) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const tenantCode = useSession((state) => state.tenantCode);
  const showFirmName = useSettings((state) => state.showFirmNameInMenu);
  const updateSettings = useSettings((state) => state.update);
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const limit = useUploadLimit('logos');
  const [copied, setCopied] = useState(false);
  const linkBox = useRef<HTMLInputElement>(null);

  // The firm being themed: the one the session works in. Its own code opens the sign-in
  // page in its look, where no other company has a firm with that code.
  const firms = useQuery<readonly FirmSummary[], ApiError>({
    queryKey: ['my-firms'],
    queryFn: listMyFirms,
    staleTime: 5 * 60_000,
  });
  const firm = firms.data?.find((candidate) => candidate.firmId === currentFirmId());
  const firmCode = firm?.code.trim().toLowerCase() ?? '';
  const signInLook = useQuery<LoginBranding, unknown>({
    queryKey: ['login-branding', firmCode],
    queryFn: ({ signal }) => fetchLoginBranding(firmCode, signal),
    enabled: firmCode !== '',
    retry: false,
  });
  const firmLink =
    signInLook.data?.firmCode?.toLowerCase() === firmCode && firmCode !== '';

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const choose = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    // Cleared, so choosing the same file again still reads it.
    event.target.value = '';
    if (!file) return;

    const refusal = limit.refusal(file);
    setProblem(refusal);
    if (refusal !== null) return;

    setReading(true);
    try {
      onChange(await prepareLogo(file));
    } catch (cause) {
      setProblem(
        cause instanceof LogoError && cause.reason === 'notPicture'
          ? t('themes.logoNotPicture')
          : t('themes.logoUnreadable'),
      );
    } finally {
      setReading(false);
    }
  };

  const link = firmLink
    ? signInLink(firmCode)
    : tenantCode?.trim()
      ? signInLink(tenantCode)
      : null;

  const copy = async (): Promise<void> => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // No clipboard here (an address without HTTPS): the link is selected to copy by hand.
      linkBox.current?.select();
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <SettingsCard title={t('themes.logo')} right={null}>
        <div className="flex flex-wrap items-center gap-4">
          <div
            className="inline-grid h-20 min-w-20 max-w-56 shrink-0 place-items-center overflow-hidden rounded-2xl border border-line bg-white px-3"
            role="img"
            aria-label={logo ? t('themes.logo') : t('themes.noLogo')}
          >
            {isLogo(logo) ? (
              <img src={logo} alt="" className="h-14 w-auto max-w-full object-contain" />
            ) : (
              <IconImage className="size-7 text-slate-400" />
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-xs text-ink-muted">
              {t('themes.logoHint')} {limit.note}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <label
                className={clsx(
                  'btn-secondary btn-sm cursor-pointer focus-within:ring-2 focus-within:ring-brand-500/40',
                  (disabled || reading) && 'pointer-events-none opacity-60',
                )}
              >
                <IconUpload className="size-4" />
                {logo ? t('themes.replaceLogo') : t('themes.uploadLogo')}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
                  className="sr-only"
                  disabled={disabled || reading}
                  onChange={(event) => void choose(event)}
                />
              </label>
              {logo && (
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  disabled={disabled || reading}
                  onClick={() => {
                    setProblem(null);
                    onChange(null);
                  }}
                >
                  <IconTrash className="size-4" />
                  {t('themes.removeLogo')}
                </button>
              )}
            </div>
            {problem && (
              <p
                role="alert"
                className="text-xs font-medium text-red-700 dark:text-red-300"
              >
                {problem}
              </p>
            )}
          </div>
        </div>
        <div className="border-t border-line pt-3">
          <CheckField
            label={t('themes.showFirmName')}
            checked={showFirmName}
            disabled={disabled}
            onChange={(checked) => updateSettings({ showFirmNameInMenu: checked })}
          />
          <p className="mt-0.5 ps-[1.625rem] text-xs text-ink-muted">
            {t('themes.showFirmNameHint')}
          </p>
        </div>
      </SettingsCard>

      {link && (
        <SettingsCard title={t('themes.signInPage')} right={null}>
          <p className="text-xs text-ink-muted">
            {firmLink ? t('themes.signInFirm') : t('themes.signInCompany')}
          </p>
          <div className="flex min-w-0 items-stretch">
            <div className="relative min-w-0 flex-1">
              <IconLink className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
              <input
                ref={linkBox}
                readOnly
                value={link}
                aria-label={t('themes.signInPage')}
                onFocus={(event) => event.target.select()}
                className="field-input rounded-e-none ps-9 font-mono text-xs"
              />
            </div>
            <button
              type="button"
              className="btn-secondary rounded-s-none"
              onClick={() => void copy()}
            >
              {copied ? (
                <IconCheck className="size-4 text-emerald-600" />
              ) : (
                <IconCopy className="size-4" />
              )}
              <span aria-live="polite">
                {copied ? t('themes.copied') : t('themes.copyLink')}
              </span>
            </button>
          </div>
          <SignInPreview logo={logo} accent={accent} name={firm?.name ?? ''} />
        </SettingsCard>
      )}
    </div>
  );
}

/** The top of the sign-in page in the firm's colour, with its logo: how it greets people. */
function SignInPreview({
  logo,
  accent,
  name,
}: {
  readonly logo: string | null;
  readonly accent: string | null;
  readonly name: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const style = useMemo(
    () => previewVariables(accent, false) as React.CSSProperties,
    [accent],
  );

  return (
    <div className="login-preview" style={style} aria-hidden="true">
      <span className="login-logo login-logo-sm">
        {isLogo(logo) ? (
          <img src={logo} alt="" />
        ) : (
          <IconImage className="size-4 text-slate-400" />
        )}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-white">
          <bdi>{name || t('app.name')}</bdi>
        </span>
        <span className="block truncate text-xs text-white/80">{t('signIn.title')}</span>
      </span>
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
function ThemePreview({
  choice,
  logo,
}: {
  readonly choice: ThemeChoice;
  readonly logo: string | null;
}): React.JSX.Element {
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
        {isLogo(logo) ? (
          <img src={logo} alt="" className="size-5 rounded-md bg-white object-contain" />
        ) : (
          <span className="size-5 rounded-md bg-brand-600" />
        )}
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
