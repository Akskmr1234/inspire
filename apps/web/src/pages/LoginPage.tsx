import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import i18next from 'i18next';
import clsx from 'clsx';
import { Spinner } from '@/components/ReportFrame';
import {
  IconArrowRight,
  IconArrowUp,
  IconEye,
  IconEyeOff,
  IconLock,
} from '@/components/icons';
import { MfaSignInStep } from '@/components/MfaSignInStep';
import { ApiError, getStoredTenantCode, type MfaChallenge } from '@/lib/api';
import { brand } from '@/lib/brand';
import { useSession, type Language } from '@/stores/session';

/**
 * The sign-in screen: the product on one side, the form on the other.
 *
 * The form asks for as little as it can. A company code remembered from the last
 * sign-in is shown as a line of text with a way to change it, not a box to retype
 * every morning, and the language can be switched before signing in, so nobody who
 * reads Arabic has to get through an English screen first.
 */
export function LoginPage(): React.JSX.Element {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const signIn = useSession((s) => s.signIn);

  // A company code is an identifier, not a secret: it is kept from the last
  // successful sign-in and offered again.
  const [remembered] = useState(() => getStoredTenantCode() ?? '');
  const [tenantCode, setTenantCode] = useState(remembered);
  const [editingCompany, setEditingCompany] = useState(remembered === '');
  // Only when somebody chose to change it does the company box take the focus.
  const [companyAsked, setCompanyAsked] = useState(false);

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
      const pending = await signIn(userName.trim(), password, tenantCode.trim());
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

  return (
    <div className="login-layout">
      <BrandPanel />

      <main className="login-main">
        <div className="login-topbar">
          {/* The panel beside the form names the product on wide screens; here it
              is the only place that does. */}
          <BrandMark className="lg:invisible" />
          <LanguageSwitch />
        </div>

        <div className="login-form-wrap">
          <div className="login-card">
            <div className="login-emblem" aria-hidden="true">
              <IconLock className="size-6" />
            </div>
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
                <p className="login-eyebrow">{t('signIn.workspace')}</p>
                <h1 className="mt-2 text-3xl leading-tight font-bold tracking-tight text-ink sm:text-4xl">
                  {t('signIn.title')}
                </h1>
                <p className="mt-1.5 text-sm text-ink-muted">
                  {t('signIn.welcome', { name: t('app.name') })}
                </p>

                {error !== null && (
                  <p role="alert" className="alert-error mt-6">
                    {error}
                  </p>
                )}

                {error === null && searchParams.get('passwordChanged') === '1' && (
                  <p role="status" className="alert-success mt-6">
                    {t('signIn.passwordChanged')}
                  </p>
                )}

                <fieldset disabled={busy} className="login-fields mt-8 min-w-0 space-y-5">
                  <legend className="sr-only">{t('signIn.subtitle')}</legend>
                  {editingCompany ? (
                    <div>
                      <label htmlFor="tenantCode" className="field-label">
                        {t('signIn.company')}
                      </label>
                      <input
                        id="tenantCode"
                        className="field-input min-h-11"
                        value={tenantCode}
                        onChange={(e) => setTenantCode(e.target.value)}
                        aria-describedby="tenantCodeHint"
                        autoComplete="organization"
                        autoCapitalize="none"
                        autoFocus={companyAsked}
                        spellCheck={false}
                      />
                      <p id="tenantCodeHint" className="mt-1.5 text-xs text-ink-muted">
                        {t('signIn.companyHint')}
                      </p>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface-2 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <p className="text-xs text-ink-muted">{t('signIn.company')}</p>
                        <p className="truncate font-mono text-sm font-semibold text-ink">
                          {tenantCode}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCompanyAsked(true);
                          setEditingCompany(true);
                        }}
                        className="shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-brand-600 transition hover:bg-brand-500/10 dark:text-brand-300"
                      >
                        {t('signIn.changeCompany')}
                      </button>
                    </div>
                  )}

                  <div>
                    <label htmlFor="userName" className="field-label">
                      {t('signIn.userName')}
                    </label>
                    <input
                      id="userName"
                      className="field-input min-h-11"
                      value={userName}
                      onChange={(e) => setUserName(e.target.value)}
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="password" className="field-label">
                      {t('signIn.password')}
                    </label>
                    <div className="relative">
                      <input
                        id="password"
                        ref={passwordBox}
                        type={showPassword ? 'text' : 'password'}
                        className="field-input min-h-11 pe-11"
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
                        className="absolute inset-y-0 end-0 my-auto grid size-11 place-items-center rounded-lg text-ink-muted transition hover:bg-surface-3 hover:text-ink"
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
                  className="btn-primary login-submit group mt-7 min-h-12 w-full text-[15px]"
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

                <p className="mt-6 text-center text-xs leading-relaxed text-ink-muted">
                  {t('signIn.forgot')}
                </p>
              </form>
            )}

            {secure && (
              <p className="mt-8 flex items-center justify-center gap-1.5 text-[11px] text-ink-muted">
                <IconLock className="size-3.5" />
                {t('signIn.secure')}
              </p>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

/** The brand's tile and name, for the top of the form where the panel is not shown. */
function BrandMark({ className }: { readonly className?: string }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div className={clsx('flex min-w-0 items-center gap-2.5', className)}>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-sm font-bold text-white shadow-card">
        {brand.initials}
      </span>
      <span className="truncate text-sm font-semibold text-ink">{t('app.name')}</span>
    </div>
  );
}

/**
 * The product's side of the screen, on wide screens only. Ruled like a ledger, with
 * the name in both languages and what it covers - the one place on this screen that
 * says what the product is.
 */
function BrandPanel(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language === 'ar';
  const year = new Date().getFullYear();

  return (
    <aside className="login-brand">
      {/* The rules of a ledger page and its margin line. Decoration only. */}
      <div aria-hidden="true" className="login-brand-grid" />
      <div aria-hidden="true" className="login-orb" />

      <div className="relative flex items-center gap-3.5">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white text-base font-bold text-brand-800">
          {brand.initials}
        </span>
        <div className="min-w-0">
          <p className="truncate text-lg leading-tight font-bold">{t('app.name')}</p>
          {/* The name in the other language as well: the product works in both. */}
          <p
            lang={arabic ? 'en' : 'ar'}
            dir={arabic ? 'ltr' : 'rtl'}
            className={clsx(
              'mt-0.5 w-fit text-sm text-white/60',
              !arabic && 'font-arabic',
            )}
          >
            {arabic ? brand.appName : brand.appNameArabic}
          </p>
        </div>
      </div>

      <div className="login-story relative max-w-lg">
        <p className="mb-5 text-xs font-semibold uppercase tracking-[0.2em] text-blue-200">
          {t('signIn.connected')}
        </p>
        <p className="text-4xl leading-[1.12] font-semibold tracking-tight text-balance xl:text-5xl">
          {t('signIn.tagline')}
        </p>
        <p className="mt-6 max-w-sm text-sm leading-relaxed text-blue-100/80">
          {t('signIn.modules')}
        </p>
        <div className="login-workflow" aria-hidden="true">
          <div className="login-workflow-top">
            <span>{t('app.name')}</span>
            <span className="login-status-dot" />
          </div>
          <div className="login-workflow-chart">
            <svg viewBox="0 0 360 90" fill="none" preserveAspectRatio="none">
              <path d="M0 75H360M0 40H360M0 5H360" stroke="currentColor" opacity=".12" />
              <path
                className="login-chart-line"
                d="M0 72C30 72 35 49 65 52S100 75 130 42S175 53 200 28S230 39 260 18S310 35 360 3"
                stroke="currentColor"
                strokeWidth="2.5"
              />
            </svg>
          </div>
          <div className="login-workflow-labels">
            <span>{t('nav.sales')}</span>
            <span>{t('nav.products')}</span>
            <span>{t('nav.accounting')}</span>
          </div>
        </div>
      </div>

      <p className="relative text-xs text-blue-100/70">
        © {year} {t('app.name')}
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
    <div
      role="group"
      aria-label={t('signIn.language')}
      className="inline-flex shrink-0 rounded-lg border border-line bg-surface p-0.5"
    >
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
