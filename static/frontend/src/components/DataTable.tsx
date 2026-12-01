import Button from '@atlaskit/button/new';
import { useMemo, useState, type ReactNode } from 'react';

export interface Column<R> {
  key: string;
  label: string;
  numeric?: boolean;
  /** Heads the row when stacked, on a line of its own. */
  primary?: boolean;
  /** Never broken across lines while shown as a table. */
  nowrap?: boolean;
  /** Heading read by screen readers only, for a column whose cells say what they are, such as a button. */
  hideLabel?: boolean;
  /** When stacked, shown as the row's bold title with no label. */
  heading?: boolean;
  cell: (row: R) => ReactNode;
  /** Makes the column sortable. */
  sort?: (row: R) => string | number;
}

interface Props<R> {
  label: string;
  columns: Column<R>[];
  rows: R[];
  rowKey: (row: R, index: number) => string;
  /** How narrow the card gets before rows turn into labelled lists. */
  /** When rows become stacked cards: xwide below 1000px of table width, wide below 660px, medium below 460px. */
  stack: 'xwide' | 'wide' | 'medium' | 'never';
  initialSort?: { key: string; descending: boolean };
  pageSize?: number;
  empty?: ReactNode;
}

/**
 * A table that stays readable at any width. In a narrow card each row becomes a
 * list of label and value, so no column is hidden or cut off. Roles are explicit
 * because changing a table's display removes its semantics in some browsers.
 */
export function DataTable<R>({ label, columns, rows, rowKey, stack, initialSort, pageSize = 25, empty }: Props<R>) {
  const [sort, setSort] = useState(initialSort);
  const [showAll, setShowAll] = useState(false);
  const sortable = columns.filter((column) => column.sort);

  const sorted = useMemo(() => {
    const by = columns.find((column) => column.key === sort?.key)?.sort;
    if (!by || !sort) return rows;
    const direction = sort.descending ? -1 : 1;
    return [...rows].sort((a, b) => {
      const [x, y] = [by(a), by(b)];
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * direction;
    });
  }, [rows, columns, sort]);

  if (rows.length === 0) return <>{empty}</>;
  const visible = showAll ? sorted : sorted.slice(0, pageSize);
  const toggle = (key: string) => setSort((current) => ({ key, descending: current?.key === key ? !current.descending : true }));

  return (
    <div className={`table-box stack-${stack}`}>
      {sortable.length > 0 && (
        <div className="table-sort">
          <label>
            Sort by{' '}
            <select value={sort?.key ?? ''} onChange={(event) => setSort({ key: event.target.value, descending: true })}>
              {sortable.map((column) => <option key={column.key} value={column.key}>{column.label}</option>)}
            </select>
          </label>
          <Button appearance="subtle" spacing="compact" onClick={() => sort && toggle(sort.key)}>
            {sort?.descending ? 'Highest first' : 'Lowest first'}
          </Button>
        </div>
      )}
      <table className="data-table" role="table" aria-label={label}>
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((column) => {
              const active = sort?.key === column.key;
              return (
                <th
                  key={column.key}
                  role="columnheader"
                  scope="col"
                  className={column.numeric ? 'numeric' : undefined}
                  aria-sort={column.sort ? (active ? (sort.descending ? 'descending' : 'ascending') : 'none') : undefined}
                >
                  {column.sort ? (
                    <button type="button" onClick={() => toggle(column.key)}>
                      {column.label}
                      <span aria-hidden="true">{active ? (sort.descending ? ' ↓' : ' ↑') : ''}</span>
                    </button>
                  ) : column.hideLabel ? (
                    <span className="visually-hidden">{column.label}</span>
                  ) : (
                    column.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {visible.map((row, index) => (
            <tr key={rowKey(row, index)} role="row">
              {columns.map((column) => (
                <td key={column.key} role="cell" data-label={column.hideLabel ? '' : column.label} data-primary={column.primary || undefined} data-nowrap={column.nowrap || undefined} data-heading={column.heading || undefined} className={column.numeric ? 'numeric' : undefined}>
                  <span className="cell-value">{column.cell(row)}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > pageSize && (
        <Button appearance="subtle" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show fewer' : `Show all ${rows.length}`}
        </Button>
      )}
    </div>
  );
}
