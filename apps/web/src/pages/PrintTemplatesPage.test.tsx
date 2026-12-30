import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import '@/i18n';
import { fileOf } from '@/test/files';

/*
  A bill has to say who it is from. A layout started with no name on it, so a new firm's
  bills had none until somebody typed the company into each of the four layouts.
*/

const server = vi.hoisted(() => ({ printing: null as string | null }));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    currentFirmId: () => 'f1',
    currentBranchId: () => 'b2',
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      if (options?.method === 'PUT') return undefined;
      if (path === '/settings/printing') return { value: server.printing };
      if (path !== '/platform/firms/mine') return { value: null };
      return [
        {
          firmId: 'f1',
          code: 'MAIN',
          name: 'Inspire Trading',
          nameArabic: null,
          baseCurrency: 'QAR',
          taxRegistrationNumber: 'TRN-1',
          isActive: true,
          userCount: 1,
          branches: [
            { branchId: 'b1', address: 'Salwa Road', phone: null, email: null },
            { branchId: 'b2', address: 'Marina Walk', phone: '4444 1111', email: null },
          ],
        },
      ];
    }),
  };
});

const { request } = await import('@/lib/api');
const { PrintTemplatesPage } = await import('@/pages/PrintTemplatesPage');
const { useSession } = await import('@/stores/session');

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  vi.mocked(request).mockClear();
  server.printing = null;
  useSession.setState({ permissions: new Set(['*']) });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PrintTemplatesPage />
    </QueryClientProvider>,
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** What the layout prints, as it stands in the preview. */
const printed = (): string =>
  document.querySelector('.printed-document')?.textContent ?? '';

it('heads a layout nobody has filled in with the firm and the branch in hand', async () => {
  await waitFor(() => expect(printed()).toContain('Inspire Trading'));

  expect(printed()).toContain('Marina Walk');
  expect(printed()).toContain('4444 1111');
  expect(printed()).toContain('TRN-1');
  expect(screen.queryByLabelText('Company name')).toBeNull();
});

it('prints no logo from a file larger than the firm allows', async () => {
  await waitFor(() => expect(printed()).toContain('Inspire Trading'));
  fireEvent.click(screen.getByLabelText('Use the firm’s own details'));

  const logo = document.querySelector<HTMLInputElement>('input[type=file]')!;
  fireEvent.change(logo, { target: { files: [fileOf('sign.png', 32, 'image/png')] } });

  expect(screen.getByRole('alert').textContent).toBe(
    'sign.png is 32 MB. The largest file allowed here is 20 MB.',
  );
});

it('starts a layout’s own details from the firm’s, and saves them', async () => {
  await waitFor(() => expect(printed()).toContain('Inspire Trading'));

  fireEvent.click(screen.getByLabelText('Use the firm’s own details'));
  const name = screen.getByLabelText<HTMLInputElement>('Company name');
  expect(name.value).toBe('Inspire Trading');
  fireEvent.change(name, { target: { value: 'Inspire Retail' } });

  expect(printed()).toContain('Inspire Retail');
  expect(printed()).toContain('Marina Walk');

  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/settings/printing',
      expect.objectContaining({ method: 'PUT' }),
    ),
  );
  const sent = vi
    .mocked(request)
    .mock.calls.find(([, options]) => options?.method === 'PUT');
  const saved = JSON.parse((sent![1]!.body as { value: string }).value) as {
    templates: { company: { name: string; fromFirm: boolean } }[];
  };
  expect(saved.templates[0]!.company).toMatchObject({
    fromFirm: false,
    name: 'Inspire Retail',
  });
  expect(saved.templates[1]!.company.fromFirm).toBe(true);
});

it('leaves how each document prints as somebody else has set it since', async () => {
  await waitFor(() => expect(printed()).toContain('Inspire Trading'));
  fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));

  server.printing = JSON.stringify({
    profiles: { 'salesInvoice.tax': { preview: false } },
    copyLabels: false,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText('Templates saved.');

  const [, options] = vi
    .mocked(request)
    .mock.calls.find(([, sent]) => sent?.method === 'PUT')!;
  const saved = JSON.parse((options!.body as { value: string }).value) as {
    templates: { name: string }[];
    profiles: unknown;
    copyLabels: boolean;
  };
  expect(saved.templates).toHaveLength(5);
  expect(saved.profiles).toEqual({ 'salesInvoice.tax': { preview: false } });
  expect(saved.copyLabels).toBe(false);
});
