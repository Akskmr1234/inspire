import { useTranslation } from 'react-i18next';
import { Outlet } from 'react-router-dom';
import { useSession } from '@/stores/session';

/**
 * Screens that open ready to be worked on, for whoever may do the work.
 *
 * A list or a report opened without the right asks the server and shows its refusal. A form
 * asks for nothing until it is saved, so anybody with its address could fill one in and only
 * then be refused.
 */
export function Allowed({ right }: { readonly right: string }): React.JSX.Element {
  const { t } = useTranslation();
  const can = useSession((state) => state.can);

  return can(right) ? (
    <Outlet />
  ) : (
    <p role="alert" className="alert-error">
      {t('common.notForRole')}
    </p>
  );
}
