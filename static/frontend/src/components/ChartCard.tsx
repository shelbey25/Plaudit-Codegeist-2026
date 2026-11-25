import Button from '@atlaskit/button/new';
import { useState, type ReactNode } from 'react';
import { formatCount } from '../utils/format';
import { Card } from './Card';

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
      {asTable ? <SimpleTable {...table} /> : children}
    </Card>
  );
}

export function SimpleTable({ columns, rows }: TableData) {
  return (
    <div className="table-scroll">
      <table className="simple-table">
        <thead>
          <tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>{row.map((cell, j) => <td key={j} className={typeof cell === 'number' ? 'numeric' : undefined}>{typeof cell === 'number' ? formatCount(cell) : cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
