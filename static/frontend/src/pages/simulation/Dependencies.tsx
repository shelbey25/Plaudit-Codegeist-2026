import Button from '@atlaskit/button/new';
import { useState } from 'react';
import type { DependencyReport, RelationResult, RoleResult, Spread } from '../../../../../shared/schemas/simulation';
import { MethodNotes } from '../../components/MethodNotes';
import { Takeaway } from '../../components/Takeaway';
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
const durationPair = (a: number, b: number) => (Math.max(a, b) >= 48 ? `${Math.round((a / 24) * 10) / 10} d → ${Math.round((b / 24) * 10) / 10} d` : `${formatHours(a)} → ${formatHours(b)}`);

const KIND = { blocked: 'Blocked work, waiting on other work', children: 'Larger items, waiting for their parts' } as const;

/** How every change on this page was measured. */
const CHANGES = 'Changes are technology minus baseline, paired run by run, with 95% confidence intervals.';

const who = (r: RoleResult) => (r.label === 'Shared' ? 'People who work across groups' : r.label);

/** The answer this page gives: whose time moves most, and what that means for the decision. */
export function dependenciesTakeaway(d: DependencyReport): { answer: string; next?: string } | null {
  const moved = [...d.roles].filter((r) => Number.isFinite(r.handsOnHoursPerMonth.change.mean) && Math.abs(r.handsOnHoursPerMonth.change.mean) >= 0.5);
  moved.sort((a, b) => Math.abs(b.handsOnHoursPerMonth.change.mean) - Math.abs(a.handsOnHoursPerMonth.change.mean));
  const top = moved[0];
  const parts: string[] = [];
  let next: string | undefined;
  if (top) {
    const n = top.handsOnHoursPerMonth.change.mean;
    const hours = hoursOf(Math.abs(n));
    const busy = top.utilization && Number.isFinite(top.utilization.baseline.mean) ? `, busy ${formatPercent(top.utilization.technology.mean)} of the time instead of ${formatPercent(top.utilization.baseline.mean)}` : '';
    parts.push(n < 0 ? `${who(top)} (${top.states.join(', ')}) get ${hours} hands-on hours a month back${busy}.` : `${who(top)} (${top.states.join(', ')}) take on ${hours} more hands-on hours a month${busy}.`);
    next =
      n < 0
        ? `Decide what ${who(top)} will do with ${hours} freed hours a month. Unless it avoids hiring or overtime, it saves no money.`
        : `Check that ${who(top)} have room for ${hours} more hours a month before a pilot.`;
  }
  const idle = d.roles.filter(untouched).map(who);
  if (idle.length > 0) parts.push(`${idle.join(' and ')} ${idle.length === 1 ? 'is' : 'are'} not affected.`);
  const blocked = d.relations.find((r) => r.kind === 'blocked' && r.resolutionHours && clear(r.resolutionHours.change));
  if (blocked) parts.push(`Blocked work closes ${formatHours(Math.abs(blocked.resolutionHours!.change.mean))} ${blocked.resolutionHours!.change.mean < 0 ? 'sooner' : 'later'}.`);
  return parts.length > 0 ? { answer: parts.join(' '), next } : null;
}

/** The people who share the step the technology changes, and work that cannot close until other work does. */
export function DependenciesCard({ report: d, summary }: { report: DependencyReport; summary?: string }) {
  const [more, setMore] = useState(false);
  const lead = dependenciesTakeaway(d);
  // The tables carry each role and kind of waiting work; the findings that restate them sit with the method.
  const tables = d.roles.length > 0 || d.relations.length > 0;
  return (
    <Card
      summary={summary}
      title="What else it touches"
      subtitle="Whose time it changes, and what waits on it."
      action={
        tables ? (
          <Button appearance="subtle" spacing="compact" aria-pressed={more} onClick={() => setMore(!more)}>
            {more ? 'Key figures only' : 'All figures'}
          </Button>
        ) : undefined
      }
    >
      {lead ? (
        <Takeaway next={lead.next}>{lead.answer}</Takeaway>
      ) : (
        <p className="muted">History shows no roles or waiting work that this change would reach.</p>
      )}

      {d.roles.length > 0 && (
        <>
          <h3 className="section-title">Whose time changes</h3>
          <DataTable
            label="Roles"
            rows={d.roles}
            rowKey={(r) => r.id}
            stack="wide"
            pageSize={10}
            columns={[
              {
                key: 'label',
                label: 'Role',
                heading: true,
                cell: (r: RoleResult) => (
                  <>
                    {who(r)}
                    <span className="role-states">{r.states.join(', ')}</span>
                  </>
                ),
              },
              {
                key: 'hours',
                label: 'Hands-on hours a month',
                numeric: true,
                cell: (r) =>
                  untouched(r) ? (
                    `${hoursOf(r.handsOnHoursPerMonth.baseline.mean)}, not affected`
                  ) : (
                    <span className="shift">
                      {hoursOf(r.handsOnHoursPerMonth.baseline.mean)} → {hoursOf(r.handsOnHoursPerMonth.technology.mean)}
                      <span className={`shift-change ${clear(r.handsOnHoursPerMonth.change) ? (r.handsOnHoursPerMonth.change.mean < 0 ? 'better' : 'worse') : ''}`}>{signedHours(r.handsOnHoursPerMonth.change.mean)}</span>
                    </span>
                  ),
              },
              {
                key: 'busy',
                label: 'Busy',
                numeric: true,
                cell: (r) =>
                  !r.utilization ? 'Shared team' : untouched(r) ? formatPercent(r.utilization.baseline.mean) : `${formatPercent(r.utilization.baseline.mean)} → ${formatPercent(r.utilization.technology.mean)}`,
              },
              ...(more
                ? [
                    { key: 'people', label: 'People', numeric: true, cell: (r: RoleResult) => (r.peopleSimulated === null ? `${r.peopleInHistory} in history` : `${r.peopleSimulated} simulated, ${r.peopleInHistory} in history`) },
                    { key: 'target', label: 'Their share of the changed step', numeric: true, cell: (r: RoleResult) => formatPercent(r.shareOfTarget) },
                    { key: 'ci', label: 'Change, 95% interval', numeric: true, cell: (r: RoleResult) => (untouched(r) ? 'Not affected' : interval(r.handsOnHoursPerMonth.change, signedHours)) },
                  ]
                : []),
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
              {
                key: 'resolution',
                label: 'Mean resolution',
                numeric: true,
                cell: (r) =>
                  r.resolutionHours ? (
                    <span className="shift">
                      {durationPair(r.resolutionHours.baseline.mean, r.resolutionHours.technology.mean)}
                      <span className={`shift-change ${clear(r.resolutionHours.change) ? (r.resolutionHours.change.mean < 0 ? 'better' : 'worse') : ''}`}>{signedIn('hours', r.resolutionHours.change.mean)}</span>
                    </span>
                  ) : (
                    'Not simulated'
                  ),
              },
              ...(more
                ? [
                    { key: 'share', label: 'Of items in history', numeric: true, cell: (r: RelationResult) => formatPercent(r.share) },
                    { key: 'respected', label: 'Closed after what they waited on', numeric: true, cell: (r: RelationResult) => (r.respected === null || r.respected === undefined ? 'Unknown' : formatPercent(r.respected)) },
                    { key: 'ci', label: 'Change, 95% interval', numeric: true, cell: (r: RelationResult) => (r.resolutionHours ? interval(r.resolutionHours.change, (n) => signedIn('hours', n)) : 'Not simulated') },
                  ]
                : []),
            ]}
          />
          {more && d.heldHoursPerMonth && (
            <p className="muted list-hint">
              Waiting on other work: {hoursOf(d.heldHoursPerMonth.baseline.mean)} hours a month before, {hoursOf(d.heldHoursPerMonth.technology.mean)} after.
            </p>
          )}
        </>
      )}

      <MethodNotes notes={[...(tables ? d.findings.filter((f) => f.startsWith('The people who move') || f.startsWith('These role figures')) : []), CHANGES, ...d.notes]} />
    </Card>
  );
}

/** A group that does none of the changed step and whose hands-on time does not move: a row of zeros says nothing. */
const untouched = (r: RoleResult) => r.shareOfTarget === 0 && Math.abs(r.handsOnHoursPerMonth.change.mean) < 0.05;
