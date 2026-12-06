import { useRef, useState } from 'react';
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

  // Shown only where it is true: the browser knows whether this page came over
  // HTTPS, and nothing on the page can say more than that.
  const secure = window.location.protocol === 'https:';

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    setBusy(true);

    try {
      const pending = await signIn(userName, password, tenantCode);
      if (pending) {
        setPassword('');
        setChallenge(pending);
      }
    } catch (cause) {
      // The API deliberately returns the same message for an unknown user, a
      // wrong password, a disabled account, and a locked one - so it is shown
      // verbatim rather than being interpreted into something more specific.
      setError(cause instanceof ApiError ? cause.detail : t('signIn.unreachable'));
      // Straight back to the box most likely to be wrong, ready to retype.
      passwordBox.current?.focus();
      passwordBox.current?.select();
    } finally {
      setBusy(false);
    }
  };

  const readCapsLock = (event: React.KeyboardEvent<HTMLInputElement>): void =>
    setCapsLock(event.getModifierState('CapsLock'));

  return (
    <div className="grid min-h-dvh bg-surface lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1fr)]">
      <BrandPanel />

      <main className="flex min-h-dvh flex-col">
        <div className="flex items-center justify-between gap-4 px-5 pt-5 sm:px-8 sm:pt-6">
          {/* The panel beside the form names the product on wide screens; here it
              is the only place that does. */}
          <BrandMark className="lg:invisible" />
          <LanguageSwitch />
        </div>

        <div className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8">
          <div className="w-full max-w-[380px]">
            {challenge ? (
              <MfaSignInStep
                challenge={challenge}
                tenantCode={tenantCode}
                onCancel={(message) => {
                  setChallenge(null);
                  setError(message ?? null);
                }}
              />
            ) : (
              <form onSubmit={(event) => void submit(event)} className="animate-rise">
                <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight text-ink">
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

                <div className="mt-8 space-y-5">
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
                        autoFocus={companyAsked}
                        spellCheck={false}
                      />
                      <p id="tenantCodeHint" className="mt-1.5 text-xs text-ink-subtle">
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
                      autoFocus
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
                        className="absolute inset-y-0 end-1.5 my-auto grid size-8 place-items-center rounded-md text-ink-subtle transition hover:bg-surface-3 hover:text-ink"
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
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="btn-primary group mt-8 min-h-11 w-full text-[15px]"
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
              <p className="mt-8 flex items-center justify-center gap-1.5 text-[11px] text-ink-subtle">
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
    <aside className="relative hidden overflow-hidden bg-brand-950 text-white lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
      {/* The rules of a ledger page and its margin line. Decoration only. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'repeating-linear-gradient(to bottom, transparent 0 39px, rgb(255 255 255 / 0.06) 39px 40px)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 start-8 w-px bg-red-400/35 xl:start-10"
      />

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

      <div className="relative max-w-md">
        <p className="text-4xl leading-[1.1] font-semibold tracking-tight text-balance xl:text-5xl">
          {t('signIn.tagline')}
        </p>
        <p className="mt-6 max-w-sm text-sm leading-relaxed text-white/60">
          {t('signIn.modules')}
        </p>
      </div>

      <p className="relative text-xs text-white/45">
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
              'rounded-md px-2.5 py-1 text-xs font-semibold transition',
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
