import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import i18next from 'i18next';
import clsx from 'clsx';
import { Spinner } from '@/components/ReportFrame';
import {
  IconArrowRight,
  IconArrowUp,
  IconBuilding,
  IconCheck,
  IconEye,
  IconEyeOff,
  IconLock,
  IconUser,
} from '@/components/icons';
import { MfaSignInStep } from '@/components/MfaSignInStep';
import { ApiError, getStoredTenantCode, type MfaChallenge } from '@/lib/api';
import { brand } from '@/lib/brand';
import {
  MAXIMUM_COMPANY_LENGTH,
  brandingAccent,
  brandingCode,
  brandingMode,
  companyKey,
  fetchLoginBranding,
  forgetBranding,
  initialsOf,
  isLogo,
  keepBranding,
  readKeptBranding,
  type LoginBranding,
} from '@/lib/branding';
import { showFavicon } from '@/lib/favicon';
import { useSession, type Language } from '@/stores/session';

/** How long after the last key a typed company code is looked up. */
const LOOKUP_AFTER_MS = 350;

/**
 * A name set into a sentence keeps its own direction: "Trading Co." in an Arabic
 * sentence keeps its full stop at its end, rather than the sentence's.
 */
const isolate = (name: string): string => `\u2068${name}\u2069`;

/**
 * The sign-in screen, in the look of the company being signed in to.
 *
 * The company comes from the address - `/login/<code>`, a link a firm hands its people -
 * or else from the last sign-in on this device, or as it is typed. Once it is known the
 * screen takes on its first firm's logo and colour (and its light or dark, unless the
 * person picked their own here), and the address follows the company, so it can be
 * bookmarked or shared.
 *
 * The form asks for as little as it can: a remembered company is a line with a way to
 * change it, not a box to retype every morning, and the language can be switched before
 * signing in, so nobody who reads Arabic has to get through an English screen first.
 */
export function LoginPage(): React.JSX.Element {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const { company: routeCompany } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const signIn = useSession((s) => s.signIn);
  const showBranding = useSession((s) => s.showBranding);

  // A company code is an identifier, not a secret: the address names it, or it is kept
  // from the last successful sign-in and offered again.
  const [initial] = useState(
    () => (routeCompany ?? '').trim() || (getStoredTenantCode() ?? '').trim(),
  );
  const [tenantCode, setTenantCode] = useState(initial);
  const [editingCompany, setEditingCompany] = useState(initial === '');
  // Only when somebody chose to change it does the company box take the focus.
  const [companyAsked, setCompanyAsked] = useState(false);
  // The code asked about: the one typed, once typing has paused.
  const [lookup, setLookup] = useState(() => companyKey(initial));

  const [userName, setUserName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set when the password was right and a second factor is still to pass.
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);
  const passwordBox = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  // Whether the person has typed in the company box, after which nothing fills it for them.
  const typed = useRef(false);

  // With no company named or remembered, the only company there is, where there is just
  // one: signing in needs no code then, and the screen can be in its look from the start.
  const [askOnly] = useState(initial === '');
  const only = useQuery<LoginBranding, unknown>({
    queryKey: ['login-branding', ''],
    queryFn: ({ signal }) => fetchLoginBranding('', signal),
    enabled: askOnly,
    retry: false,
  });
  const onlyCompany = only.data?.company;

  useEffect(() => {
    if (!onlyCompany || typed.current) return;

    setTenantCode(onlyCompany);
    setLookup(companyKey(onlyCompany));
    setEditingCompany(false);
  }, [onlyCompany]);

  useEffect(() => {
    const key = companyKey(tenantCode);
    if (key === lookup) return;

    const timer = window.setTimeout(() => setLookup(key), LOOKUP_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [tenantCode, lookup]);

  const askable = lookup !== '' && lookup.length <= MAXIMUM_COMPANY_LENGTH;
  const kept = useMemo(() => readKeptBranding(lookup), [lookup]);
  const branding = useQuery<LoginBranding, unknown>({
    queryKey: ['login-branding', lookup],
    queryFn: ({ signal }) => fetchLoginBranding(lookup, signal),
    enabled: askable,
    retry: false,
    // The last company's look stays up while the next is asked for, so the page goes
    // from one firm's colours to the next rather than through the plain look between.
    placeholderData: (previous) => previous,
  });

  // Only the server's own answer that no company has the code: a 404 from anything in
  // between - a proxy, an older server without this page - says nothing about the code.
  const notFound =
    askable &&
    branding.error instanceof ApiError &&
    branding.error.status === 404 &&
    branding.error.code === 'Branding.NotFound';
  const found = askable && !branding.isPlaceholderData ? branding.data : undefined;
  const previous = branding.isPlaceholderData ? branding.data : undefined;
  // What the server said, or - while it is asked, or when it cannot be reached - what
  // this device kept from the last time, else the look already on show. A code no
  // company has shows the plain look.
  const look: LoginBranding | null =
    !askable || notFound ? null : (found ?? kept ?? previous ?? null);
  // Which look is on show: when it changes, the logo and name come in again.
  const lookKey = look ? `${brandingCode(look)}:${look.firm ?? look.name}` : 'product';
  const accent = brandingAccent(look);
  const mode = brandingMode(look);

  // Before the screen is painted, so it does not open in one colour and turn another.
  useLayoutEffect(() => {
    showBranding(accent || mode ? { accent, mode } : null);
  }, [accent, mode, showBranding]);

  // The browser tab carries the logo too.
  const logo = look && isLogo(look.logo) ? look.logo : null;
  useEffect(() => showFavicon(logo), [logo]);

  // The look is kept for the next visit; one for a company that is gone, forgotten.
  useEffect(() => {
    if (found) keepBranding(found);
  }, [found]);

  useEffect(() => {
    if (notFound && kept) forgetBranding();
  }, [notFound, kept]);

  // And the address follows the company the form signs in to, once the server has
  // said which that is: `/login/<code>`, or `/login` for none.
  const shownCompany = routeCompany ?? '';
  const wantedCompany = found ? brandingCode(found) : notFound || !askable ? '' : null;
  useEffect(() => {
    if (wantedCompany === null || wantedCompany === shownCompany) return;

    const path = wantedCompany ? `/login/${encodeURIComponent(wantedCompany)}` : '/login';
    navigate(`${path}${location.search}`, { replace: true });
  }, [wantedCompany, shownCompany, location.search, navigate]);

  // A code from a link, or from last time, that no company has any more: the box, with
  // the code in it, to put right.
  useEffect(() => {
    if (notFound) setEditingCompany(true);
  }, [notFound]);

  // Wait until the pending fieldset is enabled before returning focus on failure.
  useEffect(() => {
    if (error && !busy) {
      passwordBox.current?.focus();
      passwordBox.current?.select();
    }
  }, [error, busy]);

  // Shown only where it is true: the browser knows whether this page came over
  // HTTPS, and nothing on the page can say more than that.
  const secure = window.location.protocol === 'https:';

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setError(null);
    setBusy(true);

    try {
      // A firm's code opens that firm once signed in.
      const pending = await signIn(
        userName.trim(),
        password,
        tenantCode.trim(),
        look?.firmCode ?? null,
      );
      if (pending) {
        setPassword('');
        setChallenge(pending);
      }
    } catch (cause) {
      // The API deliberately returns the same message for an unknown user, a
      // wrong password, a disabled account, and a locked one - so it is shown
      // verbatim rather than being interpreted into something more specific.
      setError(cause instanceof ApiError ? cause.detail : t('signIn.unreachable'));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const readCapsLock = (event: React.KeyboardEvent<HTMLInputElement>): void =>
    setCapsLock(event.getModifierState('CapsLock'));

  // What the box says about the code typed, once it has been asked about.
  const settled = companyKey(tenantCode) === lookup;
  const checking = askable && branding.isFetching && !found;
  const title = look ? (look.firm ?? look.name) : null;

  return (
    <div className="login-shell">
      <BrandPane look={look} lookKey={lookKey} />

      <main className="login-main">
        <div className="login-head">
          <div className="login-topbar">
            {/* The company's side names the product on wide screens; here this does. */}
            <ProductMark />
            <LanguageSwitch />
          </div>

          {/* On a phone or a tablet, the company's side of the screen is this band. */}
          <div className="login-hero" key={lookKey}>
            <LogoTile look={look} size="md" />
            <div className="min-w-0">
              <p className="truncate text-xl leading-tight font-semibold tracking-tight text-white sm:text-2xl">
                <bdi>{title ?? t('app.name')}</bdi>
              </p>
              <p className="mt-1 truncate text-sm text-white/80">
                {look && look.firm && look.firm !== look.name ? (
                  <bdi>{look.name}</bdi>
                ) : (
                  t('signIn.tagline')
                )}
              </p>
            </div>
          </div>
        </div>

        <div className="login-form-wrap">
          <div className="login-card">
            {challenge ? (
              <MfaSignInStep
                challenge={challenge}
                tenantCode={tenantCode.trim()}
                onCancel={(message) => {
                  setChallenge(null);
                  setError(message ?? null);
                }}
              />
            ) : (
              <form onSubmit={(event) => void submit(event)} aria-busy={busy}>
                <h1 className="text-2xl leading-tight font-bold tracking-tight text-ink sm:text-[1.75rem]">
                  {t('signIn.title')}
                </h1>
                <p className="login-swap mt-1 text-sm text-ink-muted" key={lookKey}>
                  {title
                    ? t('signIn.to', { name: isolate(title) })
                    : t('signIn.welcome', { name: t('app.name') })}
                </p>

                {error !== null && (
                  <p role="alert" className="alert-error mt-5">
                    {error}
                  </p>
                )}

                {error === null && searchParams.get('passwordChanged') === '1' && (
                  <p role="status" className="alert-success mt-5">
                    {t('signIn.passwordChanged')}
                  </p>
                )}

                <fieldset
                  disabled={busy}
                  className="login-fields mt-6 min-w-0 space-y-3.5"
                >
                  <legend className="sr-only">{t('signIn.subtitle')}</legend>
                  {editingCompany ? (
                    <div className="field">
                      <label htmlFor="tenantCode" className="field-label">
                        {t('signIn.company')}
                      </label>
                      <div className="relative min-w-0">
                        <IconBuilding className="login-field-icon" />
                        <input
                          id="tenantCode"
                          className="field-input ps-9 pe-10"
                          value={tenantCode}
                          onChange={(e) => {
                            typed.current = true;
                            setTenantCode(e.target.value);
                          }}
                          aria-describedby="tenantCodeHint"
                          aria-invalid={notFound && settled ? true : undefined}
                          autoComplete="organization"
                          autoCapitalize="none"
                          autoFocus={companyAsked}
                          spellCheck={false}
                          maxLength={MAXIMUM_COMPANY_LENGTH}
                        />
                        <span className="login-field-end" aria-hidden="true">
                          {checking ? (
                            <Spinner />
                          ) : found && settled ? (
                            <IconCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
                          ) : null}
                        </span>
                      </div>
                      <p
                        id="tenantCodeHint"
                        aria-live="polite"
                        className={clsx(
                          'mt-1.5 text-xs',
                          notFound && settled
                            ? 'font-medium text-red-700 dark:text-red-300'
                            : found && settled
                              ? 'font-medium text-emerald-700 dark:text-emerald-300'
                              : 'text-ink-muted',
                        )}
                      >
                        {notFound && settled
                          ? t('signIn.notFound')
                          : found && settled
                            ? t('signIn.found', {
                                name: isolate(found.firm ?? found.name),
                              })
                            : checking
                              ? t('signIn.checking')
                              : t('signIn.companyHint')}
                      </p>
                    </div>
                  ) : (
                    <div className="login-company">
                      <LogoTile
                        look={look}
                        size="sm"
                        className="login-swap"
                        key={lookKey}
                      />
                      <div className="login-swap min-w-0 flex-1" key={`${lookKey}-name`}>
                        <p className="text-[11px] leading-4 text-ink-muted">
                          {t('signIn.companyLabel')}
                        </p>
                        <p className="truncate text-sm font-semibold text-ink">
                          <bdi>
                            {look?.firmCode
                              ? (look.firm ?? look.name)
                              : (look?.name ?? tenantCode)}
                          </bdi>
                        </p>
                        {look && (
                          <p className="truncate font-mono text-[11px] leading-4 text-ink-muted">
                            {tenantCode}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCompanyAsked(true);
                          setEditingCompany(true);
                        }}
                        className="login-change"
                      >
                        {t('signIn.changeCompany')}
                      </button>
                    </div>
                  )}

                  <div className="field">
                    <label htmlFor="userName" className="field-label">
                      {t('signIn.userName')}
                    </label>
                    <div className="relative min-w-0">
                      <IconUser className="login-field-icon" />
                      <input
                        id="userName"
                        className="field-input ps-9"
                        value={userName}
                        onChange={(e) => setUserName(e.target.value)}
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        required
                      />
                    </div>
                  </div>

                  <div className="field">
                    <label htmlFor="password" className="field-label">
                      {t('signIn.password')}
                    </label>
                    <div className="relative min-w-0">
                      <IconLock className="login-field-icon" />
                      <input
                        id="password"
                        ref={passwordBox}
                        type={showPassword ? 'text' : 'password'}
                        className="field-input ps-9 pe-12"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        onKeyDown={readCapsLock}
                        onKeyUp={readCapsLock}
                        onBlur={() => setCapsLock(false)}
                        aria-describedby={capsLock ? 'capsLockNote' : undefined}
                        autoComplete="current-password"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="login-reveal"
                        aria-label={
                          showPassword
                            ? t('signIn.hidePassword')
                            : t('signIn.showPassword')
                        }
                        aria-pressed={showPassword}
                        title={
                          showPassword
                            ? t('signIn.hidePassword')
                            : t('signIn.showPassword')
                        }
                      >
                        {showPassword ? (
                          <IconEyeOff className="size-4" />
                        ) : (
                          <IconEye className="size-4" />
                        )}
                      </button>
                    </div>
                    {capsLock && (
                      <p
                        id="capsLockNote"
                        className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300"
                      >
                        <IconArrowUp className="size-3.5" />
                        {t('signIn.capsLock')}
                      </p>
                    )}
                  </div>
                </fieldset>

                <button
                  type="submit"
                  disabled={busy}
                  className="btn-primary login-submit group mt-6 min-h-12 w-full text-[15px]"
                >
                  {busy ? (
                    <>
                      <Spinner />
                      {t('signIn.working')}
                    </>
                  ) : (
                    <>
                      {t('signIn.submit')}
                      <IconArrowRight className="size-4 transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
                    </>
                  )}
                </button>

                <p className="mt-5 text-center text-xs leading-relaxed text-ink-muted">
                  {t('signIn.forgot')}
                </p>
              </form>
            )}
          </div>
        </div>

        <footer className="login-footer">
          {secure && (
            <span className="inline-flex items-center gap-1.5">
              <IconLock className="size-3.5" />
              {t('signIn.secure')}
            </span>
          )}
          {look && <span>{t('signIn.poweredBy', { name: t('app.name') })}</span>}
        </footer>
      </main>
    </div>
  );
}

/**
 * The company's logo on the white tile every logo is drawn to sit on; its initials where
 * it has none, and the product's where no company is known yet.
 */
function LogoTile({
  look,
  size,
  className,
}: {
  readonly look: LoginBranding | null;
  readonly size: 'sm' | 'md' | 'lg';
  readonly className?: string;
}): React.JSX.Element {
  const logo = look && isLogo(look.logo) ? look.logo : null;
  const initials = look
    ? initialsOf(look.firm ?? look.name) || brand.initials
    : brand.initials;

  return (
    <span
      className={clsx('login-logo', `login-logo-${size}`, className)}
      aria-hidden="true"
    >
      {logo ? (
        <img src={logo} alt="" />
      ) : (
        <span className="leading-none">{initials}</span>
      )}
    </span>
  );
}

/** The product's tile and name, over the band at the top of a narrow screen. */
function ProductMark(): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <div className="flex min-w-0 items-center gap-2 lg:invisible">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/15 text-xs font-bold text-white ring-1 ring-white/30">
        {brand.initials}
      </span>
      <span className="truncate text-sm font-semibold text-white">{t('app.name')}</span>
    </div>
  );
}

/**
 * The company's side of the screen, on wide screens: its logo, its name and a word of
 * welcome, on its own colour. Before any company is known, the product's.
 */
function BrandPane({
  look,
  lookKey,
}: {
  readonly look: LoginBranding | null;
  readonly lookKey: string;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language === 'ar';
  const year = new Date().getFullYear();
  const title = look ? (look.firm ?? look.name) : null;
  const company = look && look.firm && look.firm !== look.name ? look.name : null;

  return (
    <aside className="login-brand">
      <div aria-hidden="true" className="login-pattern" />
      <div aria-hidden="true" className="login-glow" />

      <div className="relative flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/15 text-sm font-bold ring-1 ring-white/30">
          {brand.initials}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm leading-tight font-semibold">{t('app.name')}</p>
          {/* The name in the other language as well: the product works in both. */}
          <p
            lang={arabic ? 'en' : 'ar'}
            dir={arabic ? 'ltr' : 'rtl'}
            className={clsx(
              'mt-0.5 w-fit text-xs text-white/80',
              !arabic && 'font-arabic',
            )}
          >
            {arabic ? brand.appName : brand.appNameArabic}
          </p>
        </div>
      </div>

      <div className="login-identity relative" key={lookKey}>
        <LogoTile look={look} size="lg" />
        <p className="mt-8 text-4xl leading-[1.1] font-semibold tracking-tight text-balance xl:text-5xl">
          {title ? <bdi>{title}</bdi> : t('signIn.tagline')}
        </p>
        {company && (
          <p className="mt-3 text-lg text-white/85">
            <bdi>{company}</bdi>
          </p>
        )}
        <p className="mt-6 max-w-md text-sm leading-relaxed text-white/80">
          {look ? t('signIn.brandNote') : t('signIn.modules')}
        </p>
      </div>

      <p className="relative text-xs text-white/80">
        © {year} <bdi>{look ? look.name : t('app.name')}</bdi>
      </p>
    </aside>
  );
}

const languages: readonly { readonly code: Language; readonly label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'ar', label: 'العربية' },
];

/**
 * English or Arabic, before signing in. The same setting the profile changes: it is
 * remembered on this device and turns the whole screen right to left.
 */
function LanguageSwitch(): React.JSX.Element {
  const { t } = useTranslation();
  const language = useSession((s) => s.language);
  const setLanguage = useSession((s) => s.setLanguage);

  const choose = (next: Language): void => {
    if (next === language) return;
    setLanguage(next);
    void i18next.changeLanguage(next);
  };

  return (
    <div role="group" aria-label={t('signIn.language')} className="login-language">
      {languages.map((option) => {
        const on = option.code === language;
        return (
          <button
            key={option.code}
            type="button"
            lang={option.code}
            aria-pressed={on}
            onClick={() => choose(option.code)}
            className={clsx(
              'min-h-10 rounded-md px-3 py-1 text-xs font-semibold transition',
              option.code === 'ar' && 'font-arabic',
              on ? 'bg-ink text-surface' : 'text-ink-muted hover:text-ink',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
