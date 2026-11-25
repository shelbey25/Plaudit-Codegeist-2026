import type { StateObservation } from '../../../../shared/schemas/api';
import { formatCount, formatDuration } from '../utils/format';
import { ChartCard } from './ChartCard';

/** Every value is printed, so no tooltip is needed. */
export function StateDurationsCard({ states }: { states: StateObservation[] }) {
  const rows = states
    .flatMap((s) => (s.elapsedSeconds && s.state.category !== 'done' ? [{ ...s, elapsed: s.elapsedSeconds }] : []))
    .sort((a, b) => b.elapsed.median - a.elapsed.median);
  const longest = Math.max(...rows.map((row) => row.elapsed.median), 1);
  return (
    <ChartCard
      title="Time spent in each status"
      subtitle="Median elapsed calendar time per visit. This is not labor time: it includes nights, weekends, and waiting."
      table={{
        columns: ['Status', 'Visits measured', 'Median', '90th percentile', 'Mean'],
        rows: rows.map((r) => [r.state.name, r.elapsed.n, formatDuration(r.elapsed.median), formatDuration(r.elapsed.p90), formatDuration(r.elapsed.mean)]),
      }}
    >
      {rows.length === 0 ? (
        <p className="muted">No issue left an open status in this window, so no durations are known yet.</p>
      ) : (
        <ul className="bars">
          {rows.map((row) => (
            <li key={row.state.id} className="bar-row">
              <span className="bar-name">{row.state.name}</span>
              <span className="bar-track">
                <span className="bar-fill" style={{ width: `${(row.elapsed.median / longest) * 100}%` }} />
              </span>
              <span className="bar-value">{formatDuration(row.elapsed.median)}</span>
              <span className="bar-detail">
                P90 {formatDuration(row.elapsed.p90)}, {formatCount(row.elapsed.n)} visits
              </span>
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}
