import { render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Dated } from '@/components/Dated';
import i18n from '@/i18n';

/*
  A date after an Arabic word was drawn back to front: 22-12-2026 where the document says
  2026-12-22. What a browser draws cannot be asked for here, so what is checked is that
  the date stands apart from the words, which is what keeps it whole.
*/

afterEach(() => i18n.changeLanguage('en'));

it('sets each date of an Arabic line apart from its words', async () => {
  await i18n.changeLanguage('ar');
  const { container } = render(
    <Dated>{'مسودة · 2026-12-05 · تنتهي في 2027-07-10'}</Dated>,
  );

  expect([...container.querySelectorAll('bdi')].map((date) => date.textContent)).toEqual([
    '2026-12-05',
    '2027-07-10',
  ]);
  expect(container.textContent).toBe('مسودة · 2026-12-05 · تنتهي في 2027-07-10');
});

it('keeps a time with its date', async () => {
  await i18n.changeLanguage('ar');
  const { container } = render(<Dated>{'طُبع 2026-12-05 06:27 بواسطة Sara'}</Dated>);

  expect(container.querySelector('bdi')?.textContent).toBe('2026-12-05 06:27');
});

it('leaves an English line as it is, and an Arabic one with no date', async () => {
  const { container, rerender } = render(<Dated>{'Draft · 2026-12-05 · 62.50'}</Dated>);
  expect(container.innerHTML).toBe('Draft · 2026-12-05 · 62.50');

  await i18n.changeLanguage('ar');
  rerender(<Dated>{'SL/2026/0046 · مسودة'}</Dated>);
  expect(container.innerHTML).toBe('SL/2026/0046 · مسودة');
});
