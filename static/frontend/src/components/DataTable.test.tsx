import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { formatAxis } from '../utils/format';
import { DataTable, type Column } from './DataTable';

type Row = { name: string; count: number };
const rows: Row[] = [{ name: 'Beta', count: 9 }, { name: 'Alpha', count: 10 }, { name: 'Gamma', count: 100 }];
const columns: Column<Row>[] = [
  { key: 'name', label: 'Name', primary: true, cell: (r) => r.name, sort: (r) => r.name },
  { key: 'count', label: 'Count', numeric: true, cell: (r) => String(r.count), sort: (r) => r.count },
  { key: 'plain', label: 'Plain', cell: () => 'x' },
];
const draw = (extra: Partial<Parameters<typeof DataTable<Row>>[0]> = {}) =>
  render(<DataTable label="Things" columns={columns} rows={rows} rowKey={(r) => r.name} stack="wide" initialSort={{ key: 'count', descending: true }} {...extra} />);
const names = () => screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0]!.textContent);

describe('DataTable', () => {
  it('labels every cell, so a stacked row still says what each value is', () => {
    draw();
    for (const row of screen.getAllByRole('row').slice(1)) {
      expect(within(row).getAllByRole('cell').map((cell) => cell.getAttribute('data-label'))).toEqual(['Name', 'Count', 'Plain']);
    }
  });

  it('keeps table roles, which changing display can remove', () => {
    draw();
    expect(screen.getByRole('table', { name: 'Things' }).getAttribute('role')).toBe('table');
    expect(screen.getAllByRole('columnheader')).toHaveLength(3);
  });

  it('sorts numbers as numbers, in both directions', async () => {
    draw();
    expect(names()).toEqual(['Gamma', 'Alpha', 'Beta']);
    await userEvent.click(screen.getByRole('button', { name: /^Count/ }));
    expect(names()).toEqual(['Beta', 'Alpha', 'Gamma']);
    expect(screen.getByRole('columnheader', { name: /Count/ }).getAttribute('aria-sort')).toBe('ascending');
  });

  it('can be sorted without headers, for when they are hidden', async () => {
    draw();
    await userEvent.selectOptions(screen.getByLabelText('Sort by'), 'name');
    expect(names()).toEqual(['Gamma', 'Beta', 'Alpha']);
    await userEvent.click(screen.getByRole('button', { name: 'Highest first' }));
    expect(names()).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('shows a page of rows, then all of them', async () => {
    draw({ pageSize: 2 });
    expect(names()).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Show all 3' }));
    expect(names()).toHaveLength(3);
  });

  it('shows the empty message instead of an empty table', () => {
    draw({ rows: [], empty: <p>Nothing here</p> });
    expect(screen.getByText('Nothing here')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('formatAxis', () => {
  it.each([[0, '0'], [9999, '9,999'], [10_000, '10K'], [80_000, '80K'], [1_250_000, '1.3M']])('keeps %i short', (value, text) => {
    expect(formatAxis(value)).toBe(text);
  });
});
