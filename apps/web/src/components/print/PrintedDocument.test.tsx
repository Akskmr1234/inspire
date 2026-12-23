import { screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PrintedDocument } from '@/components/print/PrintedDocument';
import i18n from '@/i18n';
import { BUILT_IN_TEMPLATES, type PrintableDocument } from '@/lib/printing';
import { useSettings } from '@/stores/settings';
import { renderPage } from '@/test/renderPage';

/*
  What a customer is handed. Printed from the Arabic interface, a date came out back to
  front, an English line had its full stop in front, and the amount was in English words;
  and a credit note said nothing of the bill it takes from.
*/

const NOTE: PrintableDocument = {
  type: 'salesReturn',
  mode: 'tax',
  number: 'SR/2026/0011',
  date: '2026-12-22',
  reference: null,
  against: { number: 'SL/2026/0042', date: '2026-12-20' },
  narration: null,
  currency: 'QAR',
  partyLabel: 'billTo',
  party: {
    name: 'Al Noor Trading W.L.L.',
    code: 'C100',
    lines: ['+974 5555 0101'],
    taxNumber: null,
  },
  warehouse: null,
  goods: [],
  entries: [],
  totals: [],
  grandTotal: 64.5,
  watermark: null,
  customerId: null,
};

const template = BUILT_IN_TEMPLATES[0]!;

/** The line of the paper an element stands on. */
const line = (text: string): string | undefined =>
  screen.getByText(text).closest('div')?.textContent;

afterEach(async () => {
  await i18n.changeLanguage('en');
  useSettings.setState({ decimals: 2 });
});

it('names the bill a credit note takes from', () => {
  renderPage(<PrintedDocument document={NOTE} template={template} />);

  expect(line('SL/2026/0042 · 2026-12-20')).toBe(
    'Against invoice: SL/2026/0042 · 2026-12-20',
  );
});

it('says nothing of a bill where it is against none', () => {
  renderPage(
    <PrintedDocument document={{ ...NOTE, against: null }} template={template} />,
  );

  expect(screen.queryByText(/Against invoice/)).toBeNull();
});

it('keeps dates, telephone numbers and names whole among Arabic', async () => {
  await i18n.changeLanguage('ar');
  renderPage(<PrintedDocument document={NOTE} template={template} />);

  for (const text of [
    '2026-12-22',
    '+974 5555 0101',
    'Al Noor Trading W.L.L.',
    'Thank you for your business.',
  ]) {
    expect(screen.getByText(text).tagName).toBe('BDI');
  }
});

it('writes the amount in the words of the language it is printed in', async () => {
  const { unmount } = renderPage(<PrintedDocument document={NOTE} template={template} />);
  screen.getByText('QAR Sixty Four and 50/100 Only');
  unmount();

  await i18n.changeLanguage('ar');
  renderPage(<PrintedDocument document={NOTE} template={template} />);
  screen.getByText('أربعة وستون و50/100 فقط QAR');
});

it('writes both where it prints in both', () => {
  renderPage(<PrintedDocument document={NOTE} template={template} bilingual />);

  screen.getByText('QAR Sixty Four and 50/100 Only');
  screen.getByText('أربعة وستون و50/100 فقط QAR');
});
