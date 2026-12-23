import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useOnHand } from '@/lib/onHand';

/*
  How many are in stock, for the windows documents are entered in: the quantities on their
  own, so that nobody is refused them for not being allowed to see what the goods cost.
*/

const { request } = vi.hoisted(() => ({
  request: vi.fn(async (path: string) => {
    void path;
    return {
      rows: [
        { productId: 'p1', warehouseId: 'w1', quantity: 3 },
        { productId: 'p1', warehouseId: 'w2', quantity: 4.5 },
        { productId: 'p2', warehouseId: 'w1', quantity: 0 },
      ],
    };
  }),
}));

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
  request,
}));

const wrapper = ({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

it('says nothing until it knows, then nought for what is not held', async () => {
  const { result } = renderHook(() => useOnHand('w1'), { wrapper });

  // Not "0 in stock", which is what a product looked like while the answer was on its way.
  expect(result.current('p1')).toBeUndefined();

  await waitFor(() => expect(result.current('p1')).toBe(7.5));
  expect(result.current('p2')).toBe(0);
  expect(result.current('never-held')).toBe(0);
});

it('asks for the quantities, not for the valuation', async () => {
  request.mockClear();
  renderHook(() => useOnHand('w1'), { wrapper });

  await waitFor(() => expect(request).toHaveBeenCalled());
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/inventory/stock/on-hand?warehouseId=w1',
  ]);
});
