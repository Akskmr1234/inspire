import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PageTabs } from './PageTabs';

function Tabs({ dir = 'ltr' }: { dir?: 'ltr' | 'rtl' }) {
  const [value, setValue] = useState('one');
  return (
    <div dir={dir}>
      <PageTabs
        value={value}
        onChange={setValue}
        tabs={['one', 'two', 'three'].map((value) => ({ value, label: value }))}
      />
    </div>
  );
}

describe('page tab keyboard navigation', () => {
  it('has one tab stop, wraps and supports Home and End', async () => {
    render(<Tabs />);
    const user = userEvent.setup();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'one' }));
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'three' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'one' }));
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'three' }));
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'one' }));
  });
  it('mirrors arrow navigation in Arabic', async () => {
    render(<Tabs dir="rtl" />);
    const user = userEvent.setup();
    await user.tab();
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'two' }));
  });
});
