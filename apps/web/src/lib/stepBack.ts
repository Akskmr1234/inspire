import { useNavigate } from 'react-router-dom';

/**
 * Back to the screen the reader came from, or to `otherwise` when they came from none:
 * the address was typed, or opened in a tab of its own.
 */
export function useStepBack(): (otherwise: () => void) => void {
  const navigate = useNavigate();

  return (otherwise) => {
    const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;

    if (index > 0) navigate(-1);
    else otherwise();
  };
}
