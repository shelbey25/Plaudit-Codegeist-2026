import type { DependencyReport, RelationResult, RoleResult, Spread } from '../../../../../shared/schemas/simulation';
import { MethodNotes } from '../../components/MethodNotes';
import { Card } from '../../components/Card';
import { DataTable } from '../../components/DataTable';
import { formatHours, formatPercent } from '../../utils/format';
import { signedIn } from './Confidence';

const hoursOf = (n: number) => (Number.isFinite(n) ? (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString('en-US') : 'Unknown');
const signedHours = (n: number) => (!Number.isFinite(n) ? 'Unknown' : hoursOf(Math.abs(n)) === hoursOf(0) ? hoursOf(0) : `${n < 0 ? '-' : '+'}${hoursOf(Math.abs(n))}`);
const interval = (s: Spread, f: (n: number) => string) => (s.ci95 ? `${f(s.ci95[0])} to ${f(s.ci95[1])}` : 'Unknown');
/** Whether the interval excludes zero, so the runs show a change one way or the other. */
const clear = (s: Spread) => s.ci95 !== undefined && (s.ci95[0] > 0 || s.ci95[1] < 0);

/** Both ends in the same unit: days once either reaches two days, as elsewhere. */
const durationPair = (a: number, b: number) => (Math.max(a, b) >= 48 ? `${Math.round((a / 24) * 10) / 10} d to ${Math.round((b / 24) * 10) / 10} d` : `${formatHours(a)} to ${formatHours(b)}`);

const KIND = { blocked: 'Blocked work, waiting on other work', children: 'Larger items, waiting for their parts' } as const;

/** The people who share the step the technology changes, and work that cannot close until other work does. */
/** How every change on this page was measured. */
const CHANGES = 'Changes are technology minus baseline, paired run by run, with 95% confidence intervals.';

export function DependenciesCard({ report: d, summary }: { report: DependencyReport; summary?: string }) {
  // The tables carry each role and waiting kind; above them go only the findings they cannot show.
  const tables = d.roles.length > 0 || d.relations.length > 0;
  const lead = tables ? d.findings.filter((f) => f.startsWith('The people who move') || f.startsWith('These role figures')) : d.findings;
  return (
    <Card
      summary={summary}
      title="What else it touches"
      subtitle="Who else does the work it changes, and what waits on it."
    >
      {lead.length > 0 ? (
        <ul className="reasons">
          {lead.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">History shows no roles or waiting work that this change would reach.</p>
      )}

      {d.roles.length > 0 && (
        <>
          <h3 className="section-title">Roles</h3>
          <DataTable
            label="Roles"
            rows={d.roles}
            rowKey={(r) => r.id}
            stack="wide"
            pageSize={10}
            columns={[
              { key: 'label', label: 'Role', heading: true, cell: (r: RoleResult) => `${r.label}: ${r.states.join(', ')}` },
              { key: 'people', label: 'People', numeric: true, cell: (r) => (r.peopleSimulated === null ? `${r.peopleInHistory} in history` : `${r.peopleSimulated} simulated, ${r.peopleInHistory} in history`) },
              { key: 'target', label: 'Their share of the changed step', numeric: true, cell: (r) => formatPercent(r.shareOfTarget) },
              {
                key: 'hours',
                label: 'Hands-on hours a month',
                numeric: true,
                cell: (r) => (untouched(r) ? hoursOf(r.handsOnHoursPerMonth.baseline.mean) : `${hoursOf(r.handsOnHoursPerMonth.baseline.mean)} to ${hoursOf(r.handsOnHoursPerMonth.technology.mean)}`),
              },
              {
                key: 'change',
                label: 'Change (95% interval)',
                numeric: true,
                cell: (r) =>
                  untouched(r) ? (
                    'Not affected'
                  ) : (
                  <span className={clear(r.handsOnHoursPerMonth.change) ? (r.handsOnHoursPerMonth.change.mean < 0 ? 'better' : 'worse') : undefined}>
                    {signedHours(r.handsOnHoursPerMonth.change.mean)} ({interval(r.handsOnHoursPerMonth.change, signedHours)})
                  </span>
                  ),
              },
              {
                key: 'busy',
                label: 'Busy',
                numeric: true,
                cell: (r) =>
                  !r.utilization ? 'Shared team' : untouched(r) ? formatPercent(r.utilization.baseline.mean) : `${formatPercent(r.utilization.baseline.mean)} to ${formatPercent(r.utilization.technology.mean)}`,
              },
            ]}
          />
        </>
      )}

      {d.relations.length > 0 && (
        <>
          <h3 className="section-title">Work that waits on other work</h3>
          <DataTable
            label="Work that waits on other work"
            rows={d.relations}
            rowKey={(r) => r.kind}
            stack="wide"
            pageSize={4}
            columns={[
              { key: 'kind', label: 'Kind', heading: true, cell: (r: RelationResult) => KIND[r.kind] },
              { key: 'share', label: 'Of items in history', numeric: true, cell: (r) => formatPercent(r.share) },
              { key: 'respected', label: 'Closed after what they waited on', numeric: true, cell: (r) => (r.respected === null || r.respected === undefined ? 'Unknown' : formatPercent(r.respected)) },
              { key: 'resolution', label: 'Mean resolution', numeric: true, cell: (r) => (r.resolutionHours ? durationPair(r.resolutionHours.baseline.mean, r.resolutionHours.technology.mean) : 'Not held') },
              {
                key: 'change',
                label: 'Change (95% interval)',
                numeric: true,
                cell: (r) =>
                  r.resolutionHours ? (
                    <span className={clear(r.resolutionHours.change) ? (r.resolutionHours.change.mean < 0 ? 'better' : 'worse') : undefined}>
                      {signedIn('hours', r.resolutionHours.change.mean)} ({interval(r.resolutionHours.change, (n) => signedIn('hours', n))})
                    </span>
                  ) : (
                    'Not simulated'
                  ),
              },
            ]}
          />
          {d.heldHoursPerMonth && (
            <p className="muted list-hint">
              Waiting on other work: {hoursOf(d.heldHoursPerMonth.baseline.mean)} hours a month before, {hoursOf(d.heldHoursPerMonth.technology.mean)} after.
            </p>
          )}
        </>
      )}

      <MethodNotes notes={[CHANGES, ...d.notes]} />
    </Card>
  );
}

/** A group that does none of the changed step and whose hands-on time does not move: a row of zeros says nothing. */
const untouched = (r: RoleResult) => r.shareOfTarget === 0 && Math.abs(r.handsOnHoursPerMonth.change.mean) < 0.05;
