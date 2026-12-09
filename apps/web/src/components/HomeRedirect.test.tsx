import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Menu } from '@/lib/menu';

vi.mock('@/lib/menu', async () => {
  const actual = await vi.importActual<typeof import('@/lib/menu')>('@/lib/menu');

  return { ...actual, fetchMenu: vi.fn() };
});

const { HomeRedirect } = await import('./HomeRedirect');
const { fetchMenu } = await import('@/lib/menu');

const menu: Menu = {
  items: [
    {
      id: '1',
      code: 'dashboard',
      label: 'Dashboard',
      labelArabic: null,
      icon: null,
      route: '/dashboard',
      module: 'core',
      children: [],
    },
  ],
};

function open(at: string): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="/dashboard" element={<p>The dashboard</p>} />
          <Route path="/sales/invoices" element={<p>The invoices</p>} />
          <Route path="*" element={<HomeRedirect />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(fetchMenu).mockReset();
  vi.mocked(fetchMenu).mockResolvedValue(menu);
});

describe('where somebody lands once signed in', () => {
  it('is the screen they opened before signing in', async () => {
    open('/login/acme?next=%2Fsales%2Finvoices');

    expect(await screen.findByText('The invoices')).toBeTruthy();
  });

  it('is home when the screen to go to is on another site', async () => {
    open('/login?next=%2F%2Fevil.example%2Fsteal');

    expect(await screen.findByText('The dashboard')).toBeTruthy();
  });

  it('is home for an address that is not the sign-in page, whatever it carries', async () => {
    open('/somewhere?next=%2Fsales%2Finvoices');

    expect(await screen.findByText('The dashboard')).toBeTruthy();
  });
});
