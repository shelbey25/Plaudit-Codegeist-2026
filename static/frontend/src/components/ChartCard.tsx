import Button from '@atlaskit/button/new';
import { useState, type ReactNode } from 'react';
import { formatCount } from '../utils/format';
import { Card } from './Card';
import { DataTable, type Column } from './DataTable';

export interface TableData {
  columns: string[];
  rows: (string | number)[][];
}

/** Every chart has a table with the same numbers. */
export function ChartCard({ title, subtitle, table, children }: { title: string; subtitle: string; table: TableData; children: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card
      title={title}
      subtitle={subtitle}
      action={
        <Button appearance="subtle" spacing="compact" onClick={() => setAsTable(!asTable)}>
          {asTable ? 'View as chart' : 'View as table'}
        </Button>
      }
    >
      {asTable ? <SimpleTable label={title} {...table} /> : children}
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
