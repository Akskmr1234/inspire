import { afterEach, describe, expect, it } from 'vitest';
import { renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';
import { useCurrency } from '@/lib/currency';
import { useSettings } from '@/stores/settings';

/*
  The country chosen in Settings names the currency on prints and reports: its symbol
  beside amounts, and its unit and subunit in an amount in words. A document in another
  currency, or a firm that has chosen none, keeps its code as before.
*/

const UNCHOSEN = {
  country: '',
  currencyCode: '',
  currencySymbol: '',
  currencyUnit: '',
  currencySubunit: '',
  currencyUnitArabic: '',
  currencySubunitArabic: '',
  indianNumbering: false,
  decimals: 2,
};

afterEach(() => {
  useSettings.setState(UNCHOSEN);
});

describe('the configured currency', () => {
  it('leaves the code and the words as they were where none is chosen', () => {
    const { result } = renderHook(() => useCurrency());

    expect(result.current.label('QAR')).toBe('QAR');
    expect(result.current.words(10, 'QAR')).toBe('QAR Ten Only');
  });

  it('writes every decimal place the firm keeps, named or not', () => {
    // A dinar bill for 1.235 said "One and 24/100": another amount than its figures.
    useSettings.setState({ decimals: 3 });
    const { result } = renderHook(() => useCurrency());

    expect(result.current.words(1.235, 'KWD')).toBe('KWD One and 235/1000 Only');
    expect(result.current.wordsArabic(1.235, 'KWD')).toBe('واحد KWD و235/1000 فقط');
  });

  it('names rupees and paise, in lakhs, for its own currency only', () => {
    useSettings.setState({
      currencyCode: 'INR',
      currencySymbol: '₹',
      currencyUnit: 'Rupees',
      currencySubunit: 'Paise',
      indianNumbering: true,
    });
    const { result } = renderHook(() => useCurrency());

    expect(result.current.label('INR')).toBe('₹');
    expect(result.current.words(120050.5, 'INR')).toBe(
      'Rupees One Lakh Twenty Thousand Fifty and Fifty Paise Only',
    );
    // A document in another currency keeps its own code.
    expect(result.current.label('QAR')).toBe('QAR');
    expect(result.current.words(10, 'QAR')).toBe('QAR Ten Only');
  });
});

describe('choosing a country', () => {
  it('fills in the currency, its names and its decimal places', async () => {
    const user = userEvent.setup();
    const { GeneralSettings } = await import('@/components/settings/SettingsSections');
    renderPage(<GeneralSettings />);

    await user.click(screen.getByRole('combobox', { name: 'Country' }));
    await user.click(screen.getByRole('option', { name: /Kuwait/ }));

    expect(useSettings.getState()).toMatchObject({
      country: 'KW',
      currencyCode: 'KWD',
      currencySymbol: 'د.ك',
      currencyUnit: 'Dinars',
      currencySubunit: 'Fils',
      currencyUnitArabic: 'دينار',
      decimals: 3,
      indianNumbering: false,
    });

    // Each part can then be corrected on its own.
    const unit = screen.getByLabelText('Main unit');
    await user.clear(unit);
    await user.type(unit, 'Kuwaiti Dinars');
    expect(useSettings.getState().currencyUnit).toBe('Kuwaiti Dinars');
    expect(useSettings.getState().currencyCode).toBe('KWD');
  });
});
