import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';
import { SerialPickerDialog } from '@/components/SerialNumbers';
import { SerialStatus } from '@/lib/stock';

/*
  Naming units is optional. The quantity follows the numbers ticked, and can be raised
  past them for units nobody has a number for.
*/

const unit = (number: string, batchNumber: string | null = null): unknown => ({
  serialNumberId: `id-${number}`,
  number,
  batchNumber,
  status: SerialStatus.inStock,
  warehouseName: 'Main',
  warrantyUntil: null,
});

const { fetchProductBatches } = vi.hoisted(() => ({
  fetchProductBatches: vi.fn(async () => [{ batchNumber: 'A001', quantity: 5 }]),
}));

vi.mock('@/lib/stock', async () => {
  const actual = await vi.importActual<typeof import('@/lib/stock')>('@/lib/stock');
  return {
    ...actual,
    fetchProductSerials: vi.fn(async () => [
      unit('SN-1', 'A001'),
      unit('SN-2', 'A001'),
      unit('SN-3', 'A002'),
    ]),
    fetchProductBatches,
    fetchStockValuation: vi.fn(async () => ({
      rows: [{ productId: 'p1', quantity: 5 }],
    })),
  };
});

const onDone = vi.fn();

const open = (props: Partial<Parameters<typeof SerialPickerDialog>[0]> = {}): void => {
  renderPage(
    <SerialPickerDialog
      productId="p1"
      productLabel="P1"
      warehouseId="w1"
      direction="out"
      chosen={[]}
      quantity={1}
      onDone={onDone}
      onClose={() => undefined}
      {...props}
    />,
  );
};

const quantity = (): HTMLInputElement =>
  screen.getByRole('spinbutton', { name: /Quantity/ });

beforeEach(() => onDone.mockClear());

describe('choosing serial numbers', () => {
  it('moves the quantity with the units ticked, up and back down', async () => {
    const user = userEvent.setup();
    open();

    await user.click(await screen.findByRole('checkbox', { name: /SN-1/ }));
    await user.click(screen.getByRole('checkbox', { name: /SN-2/ }));
    await user.click(screen.getByRole('checkbox', { name: /SN-3/ }));
    expect(quantity().value).toBe('3');

    await user.click(screen.getByRole('checkbox', { name: /SN-3/ }));
    expect(quantity().value).toBe('2');

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledWith(['SN-1', 'SN-2'], 2);
  });

  it('lets the quantity be raised for units without a number', async () => {
    const user = userEvent.setup();
    open();

    await user.click(await screen.findByRole('checkbox', { name: /SN-1/ }));
    await user.clear(quantity());
    await user.type(quantity(), '3');
    expect(screen.getByText(/2 without a number/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledWith(['SN-1'], 3);
  });

  it('says when more are asked for without a number than there are', async () => {
    const user = userEvent.setup();
    open();

    await screen.findByRole('checkbox', { name: /SN-1/ });
    await user.clear(quantity());
    await user.type(quantity(), '4');

    // Five on the shelf, three of them numbered.
    expect(await screen.findByText('Only 2 in stock without a number.')).toBeTruthy();
  });

  it('asks for the numbers where every unit in the batch has one', async () => {
    fetchProductBatches.mockResolvedValueOnce([{ batchNumber: 'A001', quantity: 2 }]);
    open({ batchNumber: 'A001' });

    expect(
      await screen.findByText('Every unit in stock has a number. Tick the ones to take.'),
    ).toBeTruthy();
  });

  it('offers only the units of the batch the line takes', async () => {
    open({ batchNumber: 'a002' });

    expect(await screen.findByRole('checkbox', { name: /SN-3/ })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /SN-1/ })).toBeNull();
  });

  it('refuses a number that is not on the shelf', async () => {
    const user = userEvent.setup();
    open();

    await screen.findByRole('checkbox', { name: /SN-1/ });
    await user.type(screen.getByPlaceholderText('Scan serial / IMEI'), 'NOPE{Enter}');
    expect(screen.getByText('NOPE not in stock here.')).toBeTruthy();
  });

  it('takes several new numbers at once on goods coming in, or none at all', async () => {
    const user = userEvent.setup();
    open({ direction: 'in', quantity: 4 });

    await user.type(screen.getByPlaceholderText('Scan serial / IMEI'), 'N1, N2');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(['N1', 'N2'], 4));
  });
});
