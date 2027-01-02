import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@/i18n';
import { AreaChart } from '@/components/charts/AreaChart';
import { DoughnutChart } from '@/components/charts/DoughnutChart';

/*
  The figures a chart shows for the mark picked out on it.

  A finger leaves a mark the moment it is lifted. Let go of the way a mouse does it, the
  figures were gone before they could be read, and no chart on a phone could be.
*/

const touch = { pointerType: 'touch' };
const mouse = { pointerType: 'mouse' };

/** As much of a pointer's event as a chart asks about: jsdom has none of its own. */
class PointerEventStandIn extends MouseEvent {
  readonly pointerType: string;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? '';
  }
}

const page = document.defaultView as unknown as Record<string, unknown>;
const own = page['PointerEvent'];
beforeAll(() => {
  page['PointerEvent'] = PointerEventStandIn;
});
afterAll(() => {
  page['PointerEvent'] = own;
});

function ring(): { readonly chart: HTMLElement; readonly slice: Element } {
  render(
    <>
      <DoughnutChart
        label="Sales by employee"
        total="400.00"
        totalNote="Sales"
        slices={[
          { key: 'a', label: 'Amal', value: 300, color: '#111111', figure: '300.00' },
          { key: 'b', label: 'Bilal', value: 100, color: '#222222', figure: '100.00' },
        ]}
      />
      <p>Elsewhere on the page</p>
    </>,
  );
  const chart = screen.getByRole('img', { name: 'Sales by employee' });
  return { chart, slice: chart.querySelector('path')! };
}

/** What stands in the middle of the ring: the whole, or the slice picked out. */
function middle(chart: HTMLElement): string {
  return chart.parentElement!.textContent ?? '';
}

describe('the figures of a mark picked out on a chart', () => {
  it('stay once the finger is lifted, until the next press elsewhere', () => {
    const { chart, slice } = ring();
    expect(middle(chart)).toContain('400.00');

    fireEvent.pointerEnter(slice, touch);
    fireEvent.pointerLeave(chart, touch);
    expect(middle(chart)).toContain('75%');
    expect(middle(chart)).toContain('Amal');

    fireEvent.pointerDown(screen.getByText('Elsewhere on the page'), touch);
    expect(middle(chart)).toContain('400.00');
  });

  it('go as soon as a mouse leaves', () => {
    const { chart, slice } = ring();

    fireEvent.pointerEnter(slice, mouse);
    expect(middle(chart)).toContain('75%');

    fireEvent.pointerLeave(chart, mouse);
    expect(middle(chart)).toContain('400.00');
  });

  it('go when the press turns out to be the start of a scroll', () => {
    const { chart, slice } = ring();

    fireEvent.pointerEnter(slice, touch);
    fireEvent.pointerCancel(chart, touch);
    fireEvent.pointerLeave(chart, touch);
    expect(middle(chart)).toContain('400.00');
  });

  it('stay beside a line as they do on a ring', () => {
    render(
      <AreaChart
        label="Sales by day"
        format={(value) => value.toFixed(2)}
        points={[
          { key: '1', value: 10, label: '1', title: 'Friday' },
          { key: '2', value: 20, label: '2', title: 'Saturday' },
        ]}
      />,
    );
    const chart = screen.getByRole('group', { name: 'Sales by day' });
    const target = [...chart.querySelectorAll('rect')].at(-1)!;

    fireEvent.pointerEnter(target, touch);
    fireEvent.pointerLeave(chart, touch);
    expect(screen.getByRole('status').textContent).toMatch(/(Fri|Satur)day/);

    fireEvent.pointerDown(document.body, touch);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
