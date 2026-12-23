import { afterEach, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import '@/i18n';
import { SettingsNotice } from '@/components/settings/SettingsNotice';
import { useSettings } from '@/stores/settings';

afterEach(() => useSettings.setState({ sync: 'local' }));

it('says when a change has not reached the firm, and nothing once it has', () => {
  useSettings.setState({ sync: 'unsent' });
  render(<SettingsNotice />);
  expect(screen.getByRole('status').textContent).toMatch(/not saved for the firm yet/);

  act(() => useSettings.setState({ sync: 'firm' }));
  expect(screen.queryByRole('status')).toBeNull();
});
