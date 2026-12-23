import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { IconLock } from '@/components/icons';
import { MfaSignInStep } from '@/components/MfaSignInStep';
import { Modal } from '@/components/Modal';
import { Spinner } from '@/components/ReportFrame';
import { ApiError, currentUserName, unanswered, type MfaChallenge } from '@/lib/api';
import { useSession } from '@/stores/session';

/**
 * Asked over the screen that is open when its session has ended. The person gives their
 * password and carries on: what they had typed is still there to be saved, in the firm
 * they were typing it in.
 */
export function SignInAgain(): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const displayName = useSession((state) => state.displayName);
  const tenantCode = useSession((state) => state.tenantCode);
  const signInAgain = useSession((state) => state.signInAgain);
  const dismissLapse = useSession((state) => state.dismissLapse);

  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set when the password was right and a second factor is still to pass.
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);

  // What was refused in the meantime is asked for again.
  const carryOn = (): void => {
    void queryClient.refetchQueries({
      predicate: (query) => query.state.status === 'error',
    });
  };

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);

    try {
      const pending = await signInAgain(password);
      setPassword('');
      if (pending) setChallenge(pending);
      else carryOn();
    } catch (cause) {
      // Refused, it is typed afresh: nobody can mend what is only dots.
      if (!unanswered(cause)) setPassword('');
      setError(
        cause instanceof ApiError ? cause.detail || cause.code : t('failure.unreachable'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('signInAgain.title')}
      size="form"
      icon={<IconLock className="size-5" />}
      onClose={dismissLapse}
    >
      {challenge ? (
        <MfaSignInStep
          challenge={challenge}
          tenantCode={tenantCode ?? ''}
          onDone={carryOn}
          onCancel={(message) => {
            setChallenge(null);
            setError(message ?? null);
          }}
        />
      ) : (
        <form
          data-no-confirm=""
          aria-busy={busy}
          onSubmit={(event) => void submit(event)}
          className="space-y-4"
        >
          <p className="text-sm text-ink">{t('signInAgain.message')}</p>

          {error !== null && (
            <p role="alert" className="alert-error">
              {error}
            </p>
          )}

          <div className="field">
            <label htmlFor="signInAgainPassword" className="field-label">
              {t('signInAgain.passwordOf', {
                name: `\u2068${displayName || currentUserName() || ''}\u2069`,
              })}
            </label>
            <input
              id="signInAgainPassword"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="field-input"
            />
          </div>

          <div className="form-actions">
            <button type="submit" disabled={busy} className="btn-primary">
              {busy && <Spinner />}
              {t('signIn.submit')}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
