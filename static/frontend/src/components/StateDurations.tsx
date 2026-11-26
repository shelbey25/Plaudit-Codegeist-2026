import type { StateObservation } from '../../../../shared/schemas/api';
import { formatCount, formatDuration, formatPercent } from '../utils/format';
import { timeShares } from '../utils/insights';
import { ChartCard } from './ChartCard';

/** Every value is printed, so no tooltip is needed. */
export function StateDurationsCard({ states }: { states: StateObservation[] }) {
  const rows = states
    .flatMap((s) => (s.elapsedSeconds && s.state.category !== 'done' ? [{ ...s, elapsed: s.elapsedSeconds }] : []))
    .sort((a, b) => b.elapsed.median - a.elapsed.median);
  const longest = Math.max(...rows.map((row) => row.elapsed.median), 1);
  const shares = new Map(timeShares(states).map((s) => [s.state.id, s.share]));
  return (
    <ChartCard
      title="Time spent in each status"
      subtitle="Median elapsed calendar time per visit, and each status's share of all measured open time. This is not labor time: it includes nights, weekends, and waiting."
      table={{
        columns: ['Status', 'Visits measured', 'Median', '90th percentile', 'Mean', 'Share of open time'],
        rows: rows.map((r) => [r.state.name, r.elapsed.n, formatDuration(r.elapsed.median), formatDuration(r.elapsed.p90), formatDuration(r.elapsed.mean), formatPercent(shares.get(r.state.id) ?? 0)]),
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
                {formatPercent(shares.get(row.state.id) ?? 0)} of open time, P90 {formatDuration(row.elapsed.p90)}, {formatCount(row.elapsed.n)} visits
              </span>
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}
