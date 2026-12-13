import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '@/components/Form';
import { Spinner } from '@/components/ReportFrame';
import { ApiError } from '@/lib/api';
import { useSession } from '@/stores/session';

/**
 * A user's first sign-in: before anything else they give their email address, first
 * name and last name, and choose a password of their own where the one they were given
 * has to go.
 *
 * An administrator adds a user with no more than a sign-in name, a starting password and
 * roles; this is where the user completes the rest. Shown in place of the application,
 * so nothing else is reachable until it is done; signing out is the only other way on.
 */
export function FirstSignInPage(): React.JSX.Element {
  const { t } = useTranslation();
  const mustChangePassword = useSession((state) => state.mustChangePassword);
  const completeProfile = useSession((state) => state.completeProfile);
  const signOut = useSession((state) => state.signOut);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);

    if (mustChangePassword && newPassword !== confirmPassword) {
      setError(t('changePassword.mismatch'));
      return;
    }

    setBusy(true);

    try {
      await completeProfile({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim(),
        currentPassword: mustChangePassword ? currentPassword : null,
        newPassword: mustChangePassword ? newPassword : null,
      });
    } catch (cause) {
      setError(
        cause instanceof ApiError ? cause.detail : t('changePassword.unreachable'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-dvh place-items-center bg-canvas px-4 py-8">
      <form
        onSubmit={(event) => void submit(event)}
        className="card animate-rise w-full max-w-lg p-5 shadow-float sm:p-6"
        aria-labelledby="first-sign-in-title"
      >
        <h1
          id="first-sign-in-title"
          className="text-lg font-semibold tracking-tight text-ink"
        >
          {t('firstSignIn.title')}
        </h1>
        <p className="mt-1 text-sm text-ink-muted">{t('firstSignIn.intro')}</p>

        {error !== null && (
          <p role="alert" className="alert-error mt-4">
            {error}
          </p>
        )}

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField
            label={t('firstSignIn.firstName')}
            value={firstName}
            onChange={setFirstName}
            required
            autoFocus
            maxLength={75}
          />
          <TextField
            label={t('firstSignIn.lastName')}
            value={lastName}
            onChange={setLastName}
            required
            maxLength={75}
          />
          <TextField
            label={t('firstSignIn.email')}
            type="email"
            value={email}
            onChange={setEmail}
            required
            maxLength={256}
            className="sm:col-span-2"
          />
        </div>

        {mustChangePassword && (
          <fieldset className="mt-5 space-y-3 border-t border-line pt-4">
            <legend className="sr-only">{t('changePassword.title')}</legend>
            <p className="text-sm text-ink-muted">{t('firstSignIn.passwordIntro')}</p>
            <div>
              <label htmlFor="firstSignInCurrent" className="field-label">
                {t('firstSignIn.givenPassword')}
              </label>
              <input
                id="firstSignInCurrent"
                type="password"
                className="field-input"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                autoComplete="current-password"
                required
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="firstSignInNew" className="field-label">
                  {t('changePassword.new')}
                </label>
                <input
                  id="firstSignInNew"
                  type="password"
                  className="field-input"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={6}
                  maxLength={12}
                  required
                />
                <p className="field-hint">{t('changePassword.policy')}</p>
              </div>
              <div>
                <label htmlFor="firstSignInConfirm" className="field-label">
                  {t('changePassword.confirm')}
                </label>
                <input
                  id="firstSignInConfirm"
                  type="password"
                  className="field-input"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={6}
                  maxLength={12}
                  required
                />
              </div>
            </div>
          </fieldset>
        )}

        <div className="mt-6 flex flex-col gap-3 sm:flex-row-reverse">
          <button type="submit" disabled={busy} className="btn-primary flex-1">
            {busy && <Spinner />}
            {busy ? t('firstSignIn.working') : t('firstSignIn.submit')}
          </button>
          <button
            type="button"
            onClick={() => void signOut()}
            disabled={busy}
            className="btn-secondary flex-1"
          >
            {t('nav.signOut')}
          </button>
        </div>
      </form>
    </div>
  );
}
