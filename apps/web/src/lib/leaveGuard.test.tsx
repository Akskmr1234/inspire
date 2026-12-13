import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, useLocation } from 'react-router-dom';
import { renderPage } from '@/test/renderPage';
import { InvoiceWindow } from '@/components/invoice/InvoiceLayout';

/*
  A transaction window sits beside the menu. A link chosen from the menu asks first where
  the window cannot hold itself, and goes straight there where it can.
*/

function Where(): React.JSX.Element {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function Screen({
  holds,
  onClose,
}: {
  readonly holds: boolean;
  readonly onClose: () => void;
}) {
  return (
    <>
      <aside className="app-sidebar">
        <Link to="/dashboard">Dashboard</Link>
      </aside>
      <Where />
      <InvoiceWindow title="New purchase" onClose={onClose} holdsOnLeave={holds}>
        <p>Entering a bill</p>
      </InvoiceWindow>
    </>
  );
}

describe('a link chosen from the menu beside a window', () => {
  it('asks first where the window cannot hold itself, and stays on No', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderPage(<Screen holds={false} onClose={onClose} />, '/purchase/invoices');

    await user.click(screen.getByRole('link', { name: 'Dashboard' }));
    expect(screen.getByText('Do you want to close?')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/purchase/invoices');

    await user.click(screen.getByRole('button', { name: 'No' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('where').textContent).toBe('/purchase/invoices');

    await user.click(screen.getByRole('link', { name: 'Dashboard' }));
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByTestId('where').textContent).toBe('/dashboard');
  });

  it('goes straight there where the window holds itself, as a new sale does', async () => {
    const user = userEvent.setup();
    renderPage(<Screen holds onClose={vi.fn()} />, '/sales/invoices');

    await user.click(screen.getByRole('link', { name: 'Dashboard' }));
    expect(screen.queryByText('Do you want to close?')).toBeNull();
    expect(screen.getByTestId('where').textContent).toBe('/dashboard');
  });
});
