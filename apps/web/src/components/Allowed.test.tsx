import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { expect, it } from 'vitest';
import documentRights from '../../../../backend/src/ERP.Application/Abstractions/Security/DocumentRights.cs?raw';
import { Allowed } from '@/components/Allowed';
import { renderPage } from '@/test/renderPage';

const screens = (
  <Routes>
    <Route element={<Allowed right="accounting:voucher:create" />}>
      <Route path="/accounting/receipts/new" element={<p>The form</p>} />
    </Route>
  </Routes>
);

it('opens a form for whoever may save it', () => {
  renderPage(screens, '/accounting/receipts/new', ['accounting:voucher:create']);

  expect(screen.getByText('The form')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('tells anybody else before they fill it in, as the server would after', () => {
  renderPage(screens, '/accounting/receipts/new', ['accounting:voucher:view']);

  expect(screen.queryByText('The form')).toBeNull();
  const said = screen.getByRole('alert').textContent ?? '';
  expect(said).not.toBe('');
  expect(documentRights).toContain(said);
});
