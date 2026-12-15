import { createContext, useContext, type ReactNode } from 'react';
import { formatCount } from '../utils/format';
import { Card } from './Card';
import { DataTable, type Column } from './DataTable';

/** Atlaskit keeps visited tabs mounted. Pause charts while their container has no size. */
export const ChartVisibility = createContext(true);

export interface TableData {
  columns: string[];
  rows: (string | number)[][];
}

/**
 * A chart with no table switch on screen. The same numbers stay in a table for
 * screen readers, so the chart is never the only way to read them.
 */
export function ChartCard({ title, subtitle, table, action, children }: { title: string; subtitle: string; table: TableData; action?: ReactNode; children: ReactNode }) {
  const visible = useContext(ChartVisibility);
  return (
    <Card title={title} subtitle={subtitle} action={action}>
      {visible && children}
      <div className="visually-hidden">
        <SimpleTable label={`${title}, as a table`} {...table} />
      </div>
    </Card>
  );
}

export function SimpleTable({ label, columns, rows }: TableData & { label: string }) {
  type Row = (string | number)[];
  const definitions: Column<Row>[] = columns.map((name, index) => ({
    key: name,
    label: name,
    heading: index === 0,
    numeric: rows.length > 0 && rows.every((row) => typeof row[index] === 'number'),
    cell: (row) => {
      const value = row[index]!;
      return typeof value === 'number' ? formatCount(value) : value;
    },
  }));
  return <DataTable label={label} columns={definitions} rows={rows} rowKey={(_row, index) => String(index)} stack={columns.length > 2 ? 'medium' : 'never'} pageSize={100} />;
}
