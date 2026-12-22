import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { LoadFromButton, type ReferenceSource } from '@/components/ReferenceLoader';
import { renderPage } from '@/test/renderPage';

/*
  Load from offers the documents this user may read. One they may not was offered like the
  rest, and answered with a refusal once a number was typed.
*/

const source = (key: string, right: string): ReferenceSource => ({
  key,
  label: key,
  right,
  list: vi.fn(async () => []),
});

const button = (
  <LoadFromButton
    sources={[
      source('Quotation', 'sales:quotation'),
      source('Order', 'sales:order'),
      source('Delivery note', 'sales:delivery-note'),
    ]}
    onLoad={vi.fn(async () => undefined)}
  />
);

it('offers only the kinds the user may read', async () => {
  renderPage(button, '/', ['sales:quotation:view', 'sales:delivery-note:view']);

  await userEvent.setup().click(screen.getByRole('button', { name: 'Load from' }));

  const kinds = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Load from' });
  expect([...kinds.options].map((option) => option.text)).toEqual([
    'Quotation',
    'Delivery note',
  ]);
});

it('is not there for somebody who may read none of them', () => {
  renderPage(button, '/', ['sales:invoice:create']);

  expect(screen.queryByRole('button', { name: 'Load from' })).toBeNull();
});
