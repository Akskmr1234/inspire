import { afterEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';
import { TaxRateForm } from '@/components/TaxRateForm';
import { useSettings } from '@/stores/settings';

/*
  A new master record's form starts in the field Settings chose for that master:
  the code by default, or the description. An edit starts on the description.
*/

const noop = (): void => undefined;

afterEach(() => {
  useSettings.setState({ masterCursor: {} });
});

describe('the cursor on a new master record', () => {
  it('starts in the code by default', () => {
    renderPage(<TaxRateForm run={noop} busy={false} />);
    expect(document.activeElement).toBe(screen.getByLabelText(/^code/i));
  });

  it('starts in the description when Settings chose it for that master', () => {
    useSettings.setState({ masterCursor: { taxRates: 'name' } });
    renderPage(<TaxRateForm run={noop} busy={false} />);
    expect(document.activeElement).toBe(
      screen.getAllByRole('textbox', { name: /^name/i })[0],
    );
  });

  it("is not moved by another master's choice", () => {
    useSettings.setState({ masterCursor: { customers: 'name' } });
    renderPage(<TaxRateForm run={noop} busy={false} />);
    expect(document.activeElement).toBe(screen.getByLabelText(/^code/i));
  });
});

describe('the cursor setting', () => {
  it('saves each master separately', async () => {
    const { GeneralSettings } = await import('@/components/settings/SettingsSections');
    renderPage(<GeneralSettings />);

    const group = screen.getByRole('radiogroup', { name: 'Brands' });
    await userEvent.click(within(group).getByRole('radio', { name: 'Description' }));

    expect(useSettings.getState().masterCursor).toEqual({ brands: 'name' });
    expect(
      within(group)
        .getByRole('radio', { name: 'Description' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    expect(
      within(screen.getByRole('radiogroup', { name: 'Products' }))
        .getByRole('radio', { name: 'Code' })
        .getAttribute('aria-checked'),
    ).toBe('true');
  });
});
