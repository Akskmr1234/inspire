import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { UploadSizes } from '@/components/settings/UploadSizes';
import { useSettings } from '@/stores/settings';

const chosen = () => {
  const { maxUploadSize, maxUploadSizeFor } = useSettings.getState();
  return { maxUploadSize, maxUploadSizeFor };
};

const box = (name: string): HTMLInputElement => screen.getByRole('textbox', { name });

describe('the largest file each module takes', () => {
  beforeEach(() => {
    useSettings.setState({
      sync: 'local',
      maxUploadSize: 20,
      maxUploadSizeFor: { importFiles: 100 },
    });
    render(<UploadSizes />);
  });

  afterEach(() => {
    cleanup();
    useSettings.getState().reset();
  });

  it('is kept once its box is left, not at every digit', async () => {
    const user = userEvent.setup();
    const every = box('Every module');

    await user.clear(every);
    await user.type(every, '150');
    expect(chosen().maxUploadSize).toBe(20);

    await user.tab();
    expect(chosen().maxUploadSize).toBe(150);
    expect(every.value).toBe('150');
  });

  it('may differ for one purpose, and is the same again once that box is emptied', async () => {
    const user = userEvent.setup();
    const logos = box('Logos');
    expect(logos.value).toBe('');
    expect(logos.placeholder).toBe('Same (20)');

    await user.type(logos, '1,5{Enter}');
    expect(chosen().maxUploadSizeFor).toEqual({ importFiles: 100, logos: 1.5 });
    expect(logos.value).toBe('1.5');

    await user.clear(logos);
    await user.tab();
    expect(chosen().maxUploadSizeFor).toEqual({ importFiles: 100 });
  });

  it('says what can be chosen, and keeps nothing else', async () => {
    const user = userEvent.setup();
    const every = box('Every module');

    await user.clear(every);
    await user.type(every, '0.1');
    await user.tab();
    expect(screen.getByText('Enter a size from 0.5 to 500 MB.')).toBeTruthy();
    expect(every.getAttribute('aria-invalid')).toBe('true');
    expect(chosen().maxUploadSize).toBe(20);

    // Emptied, it goes back: every module has to have one.
    await user.clear(every);
    await user.tab();
    expect(screen.queryByText('Enter a size from 0.5 to 500 MB.')).toBeNull();
    expect(every.value).toBe('20');
    expect(chosen().maxUploadSize).toBe(20);
  });
});
