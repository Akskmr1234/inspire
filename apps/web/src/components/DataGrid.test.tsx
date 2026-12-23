import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { blobText, setMatchingMedia, objectUrls } from '@/test/setup';
import { DataGrid, pageWindow, type GridColumn } from '@/components/DataGrid';
import { ApiError } from '@/lib/api';
import { saveGridLayout } from '@/lib/grid';
import { useSession } from '@/stores/session';

/*
  The grid is the component every list in the application is built on, so the things
  worth pinning are the ones that would be silently wrong rather than visibly broken:
  an export that splits a ledger name in two, a sort that orders by the rendered badge
  instead of the value behind it, a column a user is not entitled to reappearing from
  a stale saved layout.
*/

// The saved-arrangement endpoints. Left unmocked they reach the network, and the
// grid's own error handling would swallow the failure and make every test pass for
// the wrong reason.
vi.mock('@/lib/grid', () => ({
  fetchGridLayout: vi.fn(async () => null),
  saveGridLayout: vi.fn(async () => undefined),
  resetGridLayout: vi.fn(async () => undefined),
}));

interface Row {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly amount: number;
}

const rows: readonly Row[] = [
  { id: '1', code: 'B-002', name: 'Smith, J', amount: 250.5 },
  { id: '2', code: 'A-001', name: 'Adams "Tony" Ltd', amount: 1200 },
  { id: '3', code: 'C-003', name: 'Zephyr\nWorks', amount: 30 },
];

const columns: readonly GridColumn<Row>[] = [
  { key: 'code', header: 'Code', value: (row) => row.code },
  { key: 'name', header: 'Name', value: (row) => row.name },
  {
    key: 'amount',
    header: 'Amount',
    value: (row) => row.amount,
    numeric: true,
    render: (row) => row.amount.toFixed(2),
  },
  {
    key: 'cost',
    header: 'Cost',
    value: () => 'secret',
    requiredPermission: 'inventory:product:edit',
  },
];

function grid(): React.JSX.Element {
  return (
    <DataGrid gridKey="test" rows={rows} columns={columns} rowKey={(row) => row.id} />
  );
}

/** The header cells of the first row only — the second row holds the per-column
    search boxes, whose labels also carry the column name. */
function headerNames(): readonly string[] {
  const first = screen.getAllByRole('row')[0]!;
  return within(first)
    .getAllByRole('columnheader')
    .map((cell) => cell.textContent ?? '');
}

/** The codes as the table currently has them, top to bottom. */
function renderedCodes(): readonly string[] {
  return screen
    .getAllByRole('row')
    .slice(2) // the header row and the per-column search row
    .map((row) => within(row).getAllByRole('cell')[0]?.textContent ?? '');
}

beforeEach(() => {
  setMatchingMedia(); // wide viewport: the table, not the cards
  useSession.setState({ permissions: new Set<string>(['*']) });
});

describe('sorting', () => {
  it('is operable from the keyboard', async () => {
    const user = userEvent.setup();
    render(grid());

    const header = screen.getByRole('button', { name: /code/i });

    // Tab to it and press Enter. A `<th>` with an onClick — which is what this was
    // before — takes no focus and answers no key, so this is the whole point.
    header.focus();
    expect(document.activeElement).toBe(header);

    await user.keyboard('{Enter}');
    expect(renderedCodes()).toEqual(['A-001', 'B-002', 'C-003']);

    await user.keyboard('{Enter}');
    expect(renderedCodes()).toEqual(['C-003', 'B-002', 'A-001']);
  });

  it('reports its direction to assistive technology', async () => {
    const user = userEvent.setup();
    render(grid());

    const cell = within(screen.getAllByRole('row')[0]!).getAllByRole('columnheader')[0]!;
    // Plain attribute reads rather than jest-dom matchers, to keep this suite to
    // the four devDependencies it actually needs.
    expect(cell.getAttribute('aria-sort')).toBeNull();

    await user.click(within(cell).getByRole('button'));
    expect(cell.getAttribute('aria-sort')).toBe('ascending');

    await user.click(within(cell).getByRole('button'));
    expect(cell.getAttribute('aria-sort')).toBe('descending');
  });

  /*
    jsdom lays nothing out, so this pins the rule rather than the pixels: the caret is
    in the layout at all times so the heading does not jump when a column is first
    sorted, and on an end-aligned column that put it between the word and the edge
    the figures are against — COST stopped ten pixels short of where 10.00 stopped,
    on every money column of every list. The browser measurement that found it is not
    something this suite can run.
  */
  it('puts the sort caret outside an end-aligned heading, not between it and the edge', () => {
    render(grid());

    const amount = screen.getByRole('button', { name: /amount/i });
    const name = screen.getByRole('button', { name: /^name$/i });

    expect(amount.className).toContain('flex-row-reverse');
    expect(name.className).not.toContain('flex-row-reverse');
  });

  it('orders by the underlying value, not the rendered text', async () => {
    const user = userEvent.setup();
    render(grid());

    // `amount` renders as a fixed-decimal string. Sorted as text "1200.00" precedes
    // "250.50"; sorted as a number it does not.
    await user.click(screen.getByRole('button', { name: /amount/i }));

    expect(renderedCodes()).toEqual(['C-003', 'B-002', 'A-001']);
  });

  it('sorts blanks last whichever way the column points', async () => {
    const user = userEvent.setup();
    const withBlank = [...rows, { id: '4', code: '', name: 'No code', amount: 0 }];

    render(
      <DataGrid
        gridKey="test"
        rows={withBlank}
        columns={columns}
        rowKey={(row) => row.id}
      />,
    );

    await user.click(screen.getByRole('button', { name: /code/i }));
    expect(renderedCodes().at(-1)).toBe('');

    await user.click(screen.getByRole('button', { name: /code/i }));
    expect(renderedCodes().at(-1)).toBe('');
  });
});

describe('permissions', () => {
  it('withholds a column the user does not hold the permission for', () => {
    useSession.setState({ permissions: new Set<string>(['inventory:product:read']) });
    render(grid());

    expect(headerNames().some((name) => /cost/i.test(name))).toBe(false);
    expect(screen.queryByText('secret')).toBeNull();
  });

  it('shows it for a super administrator, whose permission list is a wildcard', () => {
    useSession.setState({ permissions: new Set<string>(['*']) });
    render(grid());

    expect(headerNames().some((name) => /cost/i.test(name))).toBe(true);
  });
});

/** Opens the list options menu, where the view controls live. */
async function openOptions(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'List options' }));
}

const columnsButton = (): HTMLElement => screen.getByRole('button', { name: 'Columns' });

describe('CSV export', () => {
  it('quotes the delimiters, quotes and newlines that would otherwise split a field', async () => {
    const user = userEvent.setup();
    objectUrls.clear();
    render(grid());

    await openOptions(user);
    await user.click(screen.getByRole('button', { name: /export/i }));

    const blob = [...objectUrls.values()].at(-1);
    expect(blob).toBeTruthy();

    const text = blobText(blob!);

    // A name holding a comma must not become two columns, an internal quote must be
    // doubled, and an embedded newline must not become a new row.
    expect(text).toContain('"Smith, J"');
    expect(text).toContain('"Adams ""Tony"" Ltd"');
    expect(text).toContain('"Zephyr\nWorks"');

    // The byte-order mark, without which Excel reads UTF-8 as the local code page and
    // turns every Arabic name into punctuation.
    expect(text.startsWith('﻿')).toBe(true);
  });

  it('exports what is on screen rather than the whole list', async () => {
    const user = userEvent.setup();
    objectUrls.clear();
    render(grid());

    await user.type(screen.getByPlaceholderText(/search/i), 'Smith');

    await waitFor(() => expect(renderedCodes()).toEqual(['B-002']));
    await openOptions(user);
    await user.click(screen.getByRole('button', { name: /export/i }));

    const text = blobText([...objectUrls.values()].at(-1)!);
    expect(text).toContain('B-002');
    expect(text).not.toContain('A-001');
  });
});

describe('the narrow viewport', () => {
  beforeEach(() => setMatchingMedia('(max-width: 639px)'));

  it('renders cards instead of a table', () => {
    render(grid());

    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText('Smith, J')).toBeTruthy();
  });

  it('still offers a way to sort, since there are no headers to click', async () => {
    const user = userEvent.setup();
    render(grid());

    await user.click(screen.getByRole('combobox', { name: /sort/i }));
    await user.click(screen.getByRole('option', { name: 'Code' }));

    const codes = screen.getAllByRole('listitem').map((item) => item.textContent ?? '');
    expect(codes[0]).toContain('A-001');

    await user.click(screen.getByRole('button', { name: /reverse/i }));

    const reversed = screen
      .getAllByRole('listitem')
      .map((item) => item.textContent ?? '');
    expect(reversed[0]).toContain('C-003');
  });

  it('withdraws the freeze control, which means nothing without columns', async () => {
    const user = userEvent.setup();
    render(grid());
    await openOptions(user);
    expect(screen.getByRole('button', { name: /export/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /freeze/i })).toBeNull();
  });

  it('leaves out the fields a row has nothing for', () => {
    render(
      <DataGrid
        gridKey="sparse"
        rows={[{ id: '1', code: 'C-001', name: 'Al Noor Trading', amount: 0 }]}
        columns={[
          { key: 'code', header: 'Code', value: (row) => row.code },
          { key: 'name', header: 'Name', value: (row) => row.name },
          { key: 'mobile', header: 'Mobile', value: () => '' },
          { key: 'state', header: 'State', value: () => null },
          { key: 'amount', header: 'Amount', value: (row) => row.amount, numeric: true },
        ]}
        rowKey={(row) => row.id}
      />,
    );

    // Scoped to the card: the columns are still there to be sorted by, which is
    // why the toolbar's sort list still names them.
    const card = within(screen.getByRole('listitem'));

    // A table can afford an empty cell; the column above it carries the meaning.
    // On a card the label travels with the row, so a blank one is a line saying
    // nothing — and a record with five of them is mostly the shape of the schema.
    expect(card.queryByText('Mobile')).toBeNull();
    expect(card.queryByText('State')).toBeNull();

    // Zero is a figure, not a blank.
    expect(card.getByText('Amount')).toBeTruthy();
    expect(card.getByText('Name')).toBeTruthy();
  });
});

describe('the empty result', () => {
  it('says so rather than drawing an empty table', async () => {
    const user = userEvent.setup();
    render(
      <DataGrid
        gridKey="test"
        rows={rows}
        columns={columns}
        rowKey={(row) => row.id}
        emptyMessage="No such ledger"
      />,
    );

    await user.type(screen.getByPlaceholderText(/search/i), 'nothing matches this');

    await waitFor(() => expect(screen.getByText('No such ledger')).toBeTruthy());
  });
});

/*
  The footer.

  How many records there are and which of them is on screen was a line of small type
  wedged into the top of the toolbar between the filters and the column picker, and
  the pager was two buttons offered only where the server had already paged the list.
  A list of four thousand rows drew all four thousand and said so in a place nobody
  reads. These pin the arrangement that replaced it.
*/
describe('the footer', () => {
  const many = Array.from({ length: 57 }, (_, index) => ({
    id: String(index),
    code: `C-${String(index).padStart(3, '0')}`,
    name: `Row ${index}`,
    amount: index,
  }));

  it('says how many records there are when they all fit', () => {
    render(
      <DataGrid gridKey="small" rows={rows} columns={columns} rowKey={(row) => row.id} />,
    );

    expect(screen.getByText(/3 records/i)).toBeTruthy();
  });

  it('pages a long list in the browser and names the range on screen', () => {
    render(
      <DataGrid
        gridKey="long"
        rows={many}
        columns={columns}
        rowKey={(row) => row.id}
        pageSize={25}
      />,
    );

    expect(screen.getByText(/1–25 of 57/i)).toBeTruthy();
    // The header row and its filter row are rows too, which is why this counts the
    // body rather than the table.
    expect(screen.getAllByRole('row').length).toBe(25 + 2);
  });

  it('offers numbered pages, and goes to the one that is pressed', async () => {
    const user = userEvent.setup();
    render(
      <DataGrid
        gridKey="long"
        rows={many}
        columns={columns}
        rowKey={(row) => row.id}
        pageSize={25}
      />,
    );

    await user.click(screen.getByRole('button', { name: /go to page 3/i }));

    expect(screen.getByText(/51–57 of 57/i)).toBeTruthy();
    expect(screen.getByText('C-056')).toBeTruthy();
  });

  it('says how much of the list a search left, without losing the total', async () => {
    const user = userEvent.setup();
    render(
      <DataGrid
        gridKey="long"
        rows={many}
        columns={columns}
        rowKey={(row) => row.id}
        pageSize={25}
      />,
    );

    await user.type(screen.getByPlaceholderText(/search/i), 'C-04');

    // Ten rows match: C-040 to C-049. The count is what matched, and the total it
    // came out of is kept beside it — a filtered count on its own is a number
    // nobody can calibrate.
    await waitFor(() => expect(screen.getByText(/10 records/i)).toBeTruthy());
    expect(screen.getByText(/\(of 57\)/i)).toBeTruthy();
  });

  it('takes the page back to the start when a search narrows the list', async () => {
    const user = userEvent.setup();
    render(
      <DataGrid
        gridKey="long"
        rows={many}
        columns={columns}
        rowKey={(row) => row.id}
        pageSize={10}
      />,
    );

    await user.click(screen.getByRole('button', { name: /go to page 5/i }));
    expect(screen.getByText(/41–50 of 57/i)).toBeTruthy();

    await user.type(screen.getByPlaceholderText(/search/i), 'Row 3');

    // Eleven match — Row 3 and Row 30 to Row 39 — which is two pages, not five.
    await waitFor(() => expect(screen.getByText(/1–10 of 11/i)).toBeTruthy());
  });

  it('withdraws its own search where the screen owns one', () => {
    render(
      <DataGrid
        gridKey="server-searched"
        rows={rows}
        columns={columns}
        rowKey={(row) => row.id}
        hideSearch
      />,
    );

    // Two boxes narrowing the same list by different rules is one more than
    // anybody can use, and neither said which was which.
    expect(screen.queryByPlaceholderText(/search all columns/i)).toBeNull();
  });
});

describe('on its way to a printer', () => {
  const many: readonly Row[] = Array.from({ length: 60 }, (_, index) => ({
    id: String(index),
    code: `C-${String(index).padStart(3, '0')}`,
    name: `Party ${String(index)}`,
    amount: index,
  }));
  const goes = (moment: 'beforeprint' | 'afterprint'): void => {
    act(() => {
      window.dispatchEvent(new Event(moment));
    });
  };

  it('has every row of the list, not the page of it on screen', () => {
    render(
      <DataGrid
        gridKey="test"
        rows={many}
        columns={columns}
        rowKey={(row) => row.id}
        pageSize={25}
      />,
    );
    expect(screen.queryByText('C-059')).toBeNull();

    goes('beforeprint');
    expect(screen.getByText('C-059')).toBeTruthy();
    expect(screen.getByText('60 records')).toBeTruthy();

    goes('afterprint');
    expect(screen.queryByText('C-059')).toBeNull();
    expect(screen.getByText(/1–25 of 60/)).toBeTruthy();
  });

  it('says what the list was narrowed by, which its boxes do not', () => {
    render(
      <DataGrid
        gridKey="test"
        rows={many}
        columns={columns}
        rowKey={(row) => row.id}
        filters={
          <label>
            <input type="checkbox" checked readOnly /> Include withdrawn
          </label>
        }
      />,
    );
    fireEvent.change(screen.getByLabelText('Search…'), { target: { value: 'Party 5' } });

    goes('beforeprint');
    expect(document.querySelector('.print-scope')?.textContent).toBe(
      'Search: Party 5 · Include withdrawn',
    );
  });
});

describe('the page window', () => {
  it('draws every page while they fit', () => {
    expect(pageWindow(1, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('keeps the ends reachable and elides the middle', () => {
    expect(pageWindow(50, 100)).toEqual([1, 'gap', 49, 50, 51, 'gap', 100]);
  });

  it('holds its width as the current page moves off an end', () => {
    // A pager that changed width as it was used would shift the button under the
    // pointer between one press and the next.
    expect(pageWindow(1, 100)).toHaveLength(pageWindow(2, 100).length);
    expect(pageWindow(100, 100)).toHaveLength(pageWindow(99, 100).length);
  });

  it('never names a page that does not exist', () => {
    for (const page of [1, 2, 8, 9]) {
      for (const entry of pageWindow(page, 9)) {
        if (entry !== 'gap') {
          expect(entry).toBeGreaterThanOrEqual(1);
          expect(entry).toBeLessThanOrEqual(9);
        }
      }
    }
  });
});

/*
  A column the card view drops.

  Every list here leads its card with the identifying column, which is already the
  link into the record — so an actions column offering "Open" underneath is the
  same action twice, on the screen that can least afford the height.
*/
describe('a narrow-hidden column', () => {
  const withAction: readonly GridColumn<Row>[] = [
    ...columns.slice(0, 2),
    {
      key: 'actions',
      header: '',
      value: () => '',
      hideOnNarrow: true,
      render: () => <button type="button">Open</button>,
    },
  ];

  it('is drawn in the table, where there is room for it', () => {
    setMatchingMedia();
    render(
      <DataGrid
        gridKey="narrow"
        rows={rows}
        columns={withAction}
        rowKey={(row) => row.id}
      />,
    );

    expect(screen.getAllByRole('button', { name: 'Open' }).length).toBe(rows.length);
  });

  it('is dropped from the cards, where the row already leads with its link', () => {
    setMatchingMedia('(max-width: 639px)');
    render(
      <DataGrid
        gridKey="narrow"
        rows={rows}
        columns={withAction}
        rowKey={(row) => row.id}
      />,
    );

    expect(screen.queryAllByRole('button', { name: 'Open' })).toHaveLength(0);
    // The rows are still there — the column went, not the data.
    expect(screen.getAllByRole('listitem')).toHaveLength(rows.length);
  });
});

describe('keeping an arrangement', () => {
  const VIEW_CONTROLS = ['Columns', 'Save layout', 'Freeze first', 'Export CSV', 'Reset'];

  const shown = (): string[] =>
    screen
      .queryAllByRole('button')
      .map((button) => button.textContent?.trim() ?? '')
      .filter((text) => VIEW_CONTROLS.includes(text));

  /*
    The view controls live behind one button, so the list's own action is the only
    thing standing beside the search. Opened, they come in one order on every list.
  */
  it('keeps the view controls behind the list options button', async () => {
    const user = userEvent.setup();
    render(grid());

    expect(shown()).toEqual([]);

    await openOptions(user);

    expect(shown()).toEqual(VIEW_CONTROLS);
  });

  /*
    Arranging the columns and keeping that arrangement are one task in two steps, so
    the picker carries its own Save layout - and pressing it ends the task rather than
    leaving a panel of checkboxes standing over the list.
  */
  it('shuts the column picker once the arrangement is kept', async () => {
    const user = userEvent.setup();
    render(grid());

    await openOptions(user);
    expect(columnsButton().getAttribute('aria-pressed')).toBe('false');
    await user.click(columnsButton());

    // The picker is open, and saving is right there with it.
    await user.click(await screen.findByRole('button', { name: 'Save layout' }));

    await waitFor(() => {
      expect(screen.getByText('Layout saved')).toBeTruthy();
    });

    expect(screen.queryByRole('button', { name: 'Save layout' })).toBeNull();
  });

  it('says so when the arrangement could not be kept, and leaves it open', async () => {
    const user = userEvent.setup();
    vi.mocked(saveGridLayout).mockRejectedValueOnce(
      new ApiError(0, 'Http.Unreachable', 'You are offline.'),
    );
    render(grid());

    await openOptions(user);
    await user.click(screen.getByRole('button', { name: 'Save layout' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The list layout was not saved: You are offline.',
    );
    expect(screen.queryByText('Layout saved')).toBeNull();

    await openOptions(user);
    await user.click(await screen.findByRole('button', { name: 'Save layout' }));
    expect(await screen.findByText('Layout saved')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  /*
    A grid somebody arranged and saved is finished being arranged. Leaving the picker
    one click away means the next stray click reorders a list that was set on
    purpose, so the arrangement is shut and Edit layout is what opens it again.
  */
  it('shuts the columns once the arrangement is kept, and opens them again on request', async () => {
    const user = userEvent.setup();
    render(grid());

    await openOptions(user);
    await user.click(screen.getByRole('button', { name: 'Save layout' }));
    await waitFor(() => {
      expect(screen.getByText('Layout saved')).toBeTruthy();
    });

    // Kept: the menu offers Edit layout in place of Columns and Save layout.
    await openOptions(user);
    expect(screen.queryByRole('button', { name: 'Columns' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save layout' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Edit layout' }));

    // The picker is open again, with its own way to keep the new arrangement.
    expect(await screen.findByRole('button', { name: 'Save layout' })).toBeTruthy();
  });

  it('opens the columns again when the arrangement is thrown away', async () => {
    const user = userEvent.setup();
    render(grid());

    await openOptions(user);
    await user.click(screen.getByRole('button', { name: 'Save layout' }));
    await waitFor(() => {
      expect(screen.getByText('Layout saved')).toBeTruthy();
    });

    await openOptions(user);
    await user.click(screen.getByRole('button', { name: 'Reset' }));

    await openOptions(user);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save layout' })).toBeTruthy();
    });
    expect((columnsButton() as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('a value with nowhere to wrap', () => {
  /*
    Codes in this application are routinely one unbroken run — a barcode, a serial
    number, an SKU. A table sizes a column to the longest unbreakable thing in it and
    a card's grid track does the same, so one of those with no wrapping rule pushed a
    phone card two hundred pixels past the screen and sent three tables that had
    fitted a moment earlier into their scrollbars.
  */
  const long = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP';

  const oneRow: readonly Row[] = [{ id: '1', code: long, name: long, amount: 1 }];

  it('lets a table cell break the token rather than widen the column', () => {
    render(
      <DataGrid
        gridKey="wrap"
        rows={oneRow}
        columns={columns}
        rowKey={(row) => row.id}
        emptyMessage="none"
      />,
    );

    const cell = screen.getAllByRole('cell')[0];
    expect(cell?.className).toContain('[overflow-wrap:anywhere]');
  });

  it('keeps a short code or date whole, and lets prose wrap only between words', () => {
    // Allowed to break anywhere, a squeezed table cut "SL/2026/0002" into "SL/202"
    // over "6/0002" and a date into four lines; scrolling sideways keeps them whole.
    const mixed: readonly Row[] = [
      {
        id: '1',
        code: 'SL/2026/0002',
        name: 'Walk-in customer at the counter',
        amount: 1,
      },
    ];

    render(
      <DataGrid
        gridKey="wrap-short"
        rows={mixed}
        columns={columns}
        rowKey={(row) => row.id}
        emptyMessage="none"
      />,
    );

    const [code, name] = screen.getAllByRole('cell');
    expect(code?.className).toContain('whitespace-nowrap');
    expect(code?.className).not.toContain('[overflow-wrap:anywhere]');
    expect(name?.className).not.toContain('whitespace-nowrap');
    expect(name?.className).not.toContain('[overflow-wrap:anywhere]');
  });

  it('lets a card break it too, where there is least room for it', () => {
    setMatchingMedia('(max-width: 639px)'); // the cards, not the table
    render(
      <DataGrid
        gridKey="wrap-card"
        rows={oneRow}
        columns={columns}
        rowKey={(row) => row.id}
        emptyMessage="none"
      />,
    );

    for (const value of screen.getAllByRole('definition')) {
      expect(value.className).toContain('[overflow-wrap:anywhere]');
    }
  });
});
