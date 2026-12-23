import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  agreedFor,
  isPartlyBilled,
  discountOf,
  keepingItsShare,
  leftToBill,
  leftToReturn,
  unitsToReturn,
  openSalesOrders,
  purchaseOrderNamed,
  salesOrderNamed,
  taxRateOf,
  unbilledNotes,
} from '@/lib/loadFrom';
import {
  getPurchaseOrder,
  getSalesOrder,
  listPurchaseOrders,
  listSalesOrders,
  OrderStatus,
  SalesOrderKind,
  type OrderLineDetail,
} from '@/lib/orders';
import { listUnbilledNotes, StockDocumentType } from '@/lib/stock';

vi.mock('@/lib/orders', async (original) => ({
  ...(await original<typeof import('@/lib/orders')>()),
  getPurchaseOrder: vi.fn(),
  getSalesOrder: vi.fn(),
  listPurchaseOrders: vi.fn(),
  listSalesOrders: vi.fn(),
}));

vi.mock('@/lib/stock', async (original) => ({
  ...(await original<typeof import('@/lib/stock')>()),
  listUnbilledNotes: vi.fn(),
}));

const ordered = (line: Partial<OrderLineDetail>): OrderLineDetail => ({
  lineNumber: 1,
  productId: 'pen',
  unitId: 'each',
  quantity: 10,
  invoicedQuantity: 0,
  outstandingQuantity: 10,
  rate: 5,
  discount: 0,
  taxable: 50,
  tax: 0,
  components: [],
  ...line,
});

const page = (items: readonly object[]): never => ({ items, totalCount: 0 }) as never;

afterEach(() => vi.resetAllMocks());

describe('what an order has left to bill', () => {
  it('leaves out what is billed and what has gone on a note', () => {
    const left = leftToBill(
      [
        ordered({ invoicedQuantity: 3, outstandingQuantity: 7, notedQuantity: 2 }),
        ordered({ productId: 'book', invoicedQuantity: 10, outstandingQuantity: 0 }),
        ordered({ productId: 'cable', notedQuantity: 10 }),
      ],
      2,
    );

    expect(left).toEqual([
      { productId: 'pen', quantity: 5, rate: 5, discount: 0, taxPercentage: 0 },
    ]);
  });

  it('takes the share of the discount that goes with what is left', () => {
    const lines = [
      ordered({ quantity: 3, outstandingQuantity: 1, discount: 1, notedQuantity: 0 }),
    ];

    expect(leftToBill(lines, 2)[0]?.discount).toBe(0.33);
    expect(leftToBill(lines, 3)[0]?.discount).toBe(0.333);
  });

  it('does not leave a trace of a quantity that divides badly', () => {
    const [line] = leftToBill(
      [ordered({ quantity: 0.3, outstandingQuantity: 0.3, notedQuantity: 0.1 })],
      2,
    );

    expect(line?.quantity).toBe(0.2);
    expect(leftToBill([ordered({ outstandingQuantity: 0.3, notedQuantity: 0.3 })], 2)) //
      .toEqual([]);
  });

  it('knows an order whose first bill has already gone out', () => {
    expect(isPartlyBilled([ordered({})])).toBe(false);
    expect(isPartlyBilled([ordered({}), ordered({ invoicedQuantity: 1 })])).toBe(true);
  });

  it('says what was agreed for goods that went on a note', () => {
    const lines = [ordered({ rate: 7, discount: 10, taxable: 60, tax: 3 })];

    expect(agreedFor(lines, 'pen', 4, 2)).toEqual({
      productId: 'pen',
      quantity: 4,
      rate: 7,
      discount: 4,
      taxPercentage: 5,
    });
    expect(agreedFor(lines, 'book', 1, 2)).toBeUndefined();
  });
});

describe('the rate a line was taxed at', () => {
  it('adds up the heads rather than working back from rounded money', () => {
    const line = {
      taxable: 0.03,
      tax: 0.01,
      components: [
        { component: 2, percentage: 9, amount: 0.9 },
        { component: 3, percentage: 9, amount: 0.9 },
      ],
    };

    expect(taxRateOf(line)).toBe(18);
    expect(taxRateOf({ taxable: 200, tax: 10 })).toBe(5);
    expect(taxRateOf({ taxable: 0, tax: 0 })).toBe(0);
  });
});

describe('what a new document is offered to load from', () => {
  const row = (number: string, date: string): object => ({
    salesOrderId: number,
    number,
    date,
    customerName: 'Doha Books',
    total: 100,
  });

  it('is the open orders and the drafts, newest first, with the drafts marked', async () => {
    vi.mocked(listSalesOrders).mockImplementation((filter) =>
      Promise.resolve(
        filter.outstandingOnly
          ? page([row('SO/1', '2026-01-01'), row('SO/3', '2026-01-03')])
          : page([row('SO/2', '2026-01-02')]),
      ),
    );

    const found = await openSalesOrders(SalesOrderKind.order, 'Draft', 'doha');

    // Looked for on the server, past the hundred that are listed.
    for (const [filter] of vi.mocked(listSalesOrders).mock.calls) {
      expect(filter.search).toBe('doha');
    }

    expect(found.map((option) => [option.number, option.remark])).toEqual([
      ['SO/3', undefined],
      ['SO/2', 'Draft'],
      ['SO/1', undefined],
    ]);
  });

  it('names no price for a note, whose goods are valued at cost', async () => {
    vi.mocked(listUnbilledNotes).mockResolvedValue([
      {
        id: 'n1',
        number: 'DN/1',
        date: '2026-01-01',
        partyName: 'Doha Books',
        referenceNumber: 'SO/1',
        value: 45,
      },
    ] as never);

    expect(await unbilledNotes(StockDocumentType.deliveryNote)).toEqual([
      {
        id: 'n1',
        number: 'DN/1',
        date: '2026-01-01',
        party: 'Doha Books',
        total: null,
        remark: 'SO/1',
      },
    ]);
  });
});

describe('what is left of an invoice to return', () => {
  const line = {
    quantity: 10,
    freeQuantity: 1,
    discount: 20,
    serialNumbers: ['A', 'B', 'C'],
  };

  it('is all of it until something has come back', () => {
    expect(leftToReturn([line], 2)).toEqual([line]);
  });

  it('leaves out what its other returns brought back, with its units and discount', () => {
    expect(
      leftToReturn(
        [
          { ...line, returnedQuantity: 4, returnedSerialNumbers: ['B'] },
          { ...line, returnedQuantity: 11, returnedSerialNumbers: ['A', 'B', 'C'] },
        ],
        2,
      ),
    ).toMatchObject([
      { quantity: 6, freeQuantity: 1, discount: 12, serialNumbers: ['A', 'C'] },
    ]);
  });

  it('counts what was charged for as back before what went with it for nothing', () => {
    expect(leftToReturn([{ ...line, returnedQuantity: 10 }], 2)).toMatchObject([
      { quantity: 0, freeQuantity: 1, discount: 0 },
    ]);
  });
});

describe('the units a return can name', () => {
  const sale = (...lines: readonly object[]): Parameters<typeof unitsToReturn>[0] =>
    ({
      header: { number: 'SI/1' },
      lines: lines.map((line) => ({ productId: 'p1', discount: 0, ...line })),
    }) as never;

  it('are the ones its invoice carried and has not had back', () => {
    const invoice = sale(
      { quantity: 1, freeQuantity: 1, serialNumbers: ['A', 'B'], returnedQuantity: 0 },
      { quantity: 1, serialNumbers: ['C'], returnedSerialNumbers: ['C'] },
      { productId: 'p2', quantity: 1, serialNumbers: ['D'] },
    );

    expect(unitsToReturn(invoice, 'p1')).toEqual({
      invoice: 'SI/1',
      numbers: ['A', 'B'],
    });
  });

  it('are any at all where the invoice left one unnamed, or never carried the product', () => {
    const invoice = sale({ quantity: 3, serialNumbers: ['A', 'B'] });

    expect(unitsToReturn(invoice, 'p1')).toBeUndefined();
    expect(unitsToReturn(invoice, 'p2')).toBeUndefined();
    expect(unitsToReturn(undefined, 'p1')).toBeUndefined();
  });
});

describe('the discount a line was loaded with', () => {
  const loaded = {
    quantity: '4',
    productId: 'p1',
    ...discountOf({ quantity: 4, discount: 6 }),
  };

  it('goes with the quantity, up and down', () => {
    expect(keepingItsShare(loaded, { quantity: '1' }, 2)).toMatchObject({
      discount: '1.5',
    });
    expect(keepingItsShare(loaded, { quantity: '' }, 2)).toMatchObject({
      discount: '0',
    });
    expect(keepingItsShare(loaded, { quantity: '8' }, 2)).toMatchObject({
      discount: '12',
    });
  });

  it('is left alone by a change to anything else', () => {
    expect(keepingItsShare(loaded, { rate: '9' } as object, 2)).toEqual({ rate: '9' });
  });

  it('stays as typed once somebody has typed one, or chosen another product', () => {
    for (const patch of [{ discount: '5' }, { productId: 'p2' }]) {
      const line = { ...loaded, ...keepingItsShare(loaded, patch, 2) };
      expect(keepingItsShare(line, { quantity: '1' }, 2)).toEqual({ quantity: '1' });
    }
  });

  it('has nothing to follow where the line carried none', () => {
    const none = { ...loaded, ...discountOf({ quantity: 4, discount: 0 }) };
    expect(discountOf({ quantity: 4, discount: 0 })).toEqual({ discount: '0' });
    expect(
      keepingItsShare({ ...none, discountFor: undefined }, { quantity: '1' }, 2),
    ).toEqual({ quantity: '1' });
  });
});

describe('the order a note was filled from', () => {
  it('is found by its exact number among the open orders of that customer', async () => {
    vi.mocked(listSalesOrders).mockResolvedValue(
      page([
        { salesOrderId: 'ten', number: 'SO/10' },
        { salesOrderId: 'one', number: 'SO/1' },
      ]),
    );
    vi.mocked(getSalesOrder).mockResolvedValue({ header: { number: 'SO/1' } } as never);

    await salesOrderNamed(' SO/1 ', 'c1');

    expect(vi.mocked(listSalesOrders).mock.calls[0]?.[0]).toEqual({
      search: 'SO/1',
      partyLedgerId: 'c1',
      status: OrderStatus.confirmed,
    });
    expect(getSalesOrder).toHaveBeenCalledWith('one');
  });

  it('is nothing where the note names none, or one that is not open', async () => {
    vi.mocked(listPurchaseOrders).mockResolvedValue(
      page([{ purchaseOrderId: 'ten', number: 'PO/10' }]),
    );

    expect(await salesOrderNamed('', 'c1')).toBeNull();
    expect(await purchaseOrderNamed('PO/1', 's1')).toBeNull();
    expect(listSalesOrders).not.toHaveBeenCalled();
    expect(getPurchaseOrder).not.toHaveBeenCalled();
  });
});
