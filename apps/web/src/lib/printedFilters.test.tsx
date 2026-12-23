import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { SearchSelect } from '@/components/SearchSelect';
import { readFilters } from '@/lib/printedFilters';

/*
  A report's paper copy says what its figures are of. It is read from the boxes, so it is
  the boxes as they are drawn here that it has to make sense of.
*/

afterEach(cleanup);

function strip(boxes: React.ReactNode) {
  return readFilters(render(<div>{boxes}</div>).container);
}

const branches = [
  { value: 'b1', label: 'Head Office' },
  { value: 'b2', label: 'Al Wakrah' },
];

const picker = (value: string): React.JSX.Element => (
  <div className="field">
    <span className="field-label">Branch</span>
    <SearchSelect
      label="Branch"
      placeholder="All branches"
      clearable
      value={value}
      onChange={() => undefined}
      options={branches}
    />
  </div>
);

describe('what a report’s filters say on paper', () => {
  it('names each box and what is in it', () => {
    expect(
      strip(
        <>
          <label className="field">
            <span className="field-label">From *</span>
            <input type="date" value="2026-12-01" readOnly />
          </label>
          <label>
            Status
            <select value="2" onChange={() => undefined}>
              <option value="">All</option>
              <option value="2">Posted</option>
            </select>
          </label>
          {picker('b2')}
        </>,
      ),
    ).toEqual([
      { label: 'From', value: '2026-12-01' },
      { label: 'Status', value: 'Posted' },
      { label: 'Branch', value: 'Al Wakrah' },
    ]);
  });

  it('leaves out a box that narrows nothing', () => {
    expect(
      strip(
        <>
          {picker('')}
          <select aria-label="Status" value="" onChange={() => undefined}>
            <option value="">All statuses</option>
          </select>
          <input type="search" aria-label="Search" value="" readOnly />
        </>,
      ),
    ).toEqual([]);
  });

  it('says a tick in its own words, and only when it is ticked', () => {
    const tick = (name: string, checked: boolean): React.JSX.Element => (
      <label>
        <input type="checkbox" checked={checked} readOnly /> {name}
      </label>
    );

    expect(
      strip(
        <>
          {tick('Overdue only', true)}
          {tick('Include withdrawn', false)}
        </>,
      ),
    ).toEqual([{ label: '', value: 'Overdue only' }]);
  });

  it('does not take the order of a list for something it leaves out', () => {
    expect(
      strip(
        <div className="grid-sort">
          <select aria-label="Sort by" value="name" onChange={() => undefined}>
            <option value="name">Name</option>
          </select>
        </div>,
      ),
    ).toEqual([]);
  });
});
