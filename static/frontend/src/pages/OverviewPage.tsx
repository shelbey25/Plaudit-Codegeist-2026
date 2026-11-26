import type { ImportProgress, ObservationSnapshot, OverviewResponse } from '../../../../shared/schemas/api';
import { ActivityPanel } from '../components/ActivityPanel';
import { OrganizationPanel } from '../components/OrganizationPanel';
import { BacklogCard, WeeklyFlowCard } from '../components/FlowCharts';
import { QualityPanel } from '../components/QualityPanel';
import { StateDurationsCard } from '../components/StateDurations';
import { StatTile } from '../components/StatTile';
import { formatCount, formatDate, formatDateTime, formatDuration } from '../utils/format';

export function OverviewPage({ snapshot, job, monitoring, scope }: { snapshot: ObservationSnapshot; job: ImportProgress | null; monitoring: OverviewResponse['monitoring']; scope: string | null }) {
  const { totals, coverage, cycleTimeSeconds } = snapshot;
  return (
    <div className="stack">
      <dl className="facts">
        {scope && <Fact term="Showing only" value={`Tasks ${scope}`} />}
        <Fact term="Observed period" value={`${formatDate(snapshot.window.from)} to ${formatDate(snapshot.window.to)}`} />
        <Fact term="Activity recorded on" value={`${formatCount(coverage.activeDays)} of ${formatCount(coverage.windowDays)} days`} />
        <Fact term={scope ? 'Issues imported, whole project' : 'Issues imported'} value={job?.jobId === snapshot.importJobId ? formatCount(job.importedCases) : 'See latest import'} />
        <Fact term="Last synchronized" value={formatDateTime(snapshot.generatedAt)} />
        <Fact term="Monitoring" value={monitoring.message} wide />
      </dl>

      <div className="tiles">
        <StatTile label="Issues observed" value={formatCount(totals.cases)} note={`${formatCount(totals.casesCreated)} created in period`} />
        <StatTile label="Status transitions" value={formatCount(totals.transitions)} note={`${formatCount(totals.events)} events in total`} />
        <StatTile label="Completed" value={formatCount(totals.casesCompleted)} note={`${formatCount(totals.openAtWindowEnd)} still open`} />
        <StatTile
          label="Median cycle time"
          value={cycleTimeSeconds ? formatDuration(cycleTimeSeconds.median) : 'Unknown'}
          note={cycleTimeSeconds ? `Mean ${formatDuration(cycleTimeSeconds.mean)}, P90 ${formatDuration(cycleTimeSeconds.p90)}` : 'No issue was completed'}
        />
        <StatTile label="Reopened" value={formatCount(totals.casesReopened)} note="Issues moved out of a done status" />
        <StatTile label="Reassignments" value={formatCount(totals.assignmentChanges)} note={`${formatCount(totals.distinctActors)} people active, team total`} />
      </div>

      <div className="grid-2">
        <WeeklyFlowCard weekly={snapshot.weekly} />
        <BacklogCard weekly={snapshot.weekly} />
      </div>
      <div className="grid-2">
        <StateDurationsCard states={snapshot.states} />
        <QualityPanel quality={snapshot.quality} />
      </div>
      <OrganizationPanel projectId={snapshot.projectId} />
      <ActivityPanel activity={snapshot.activity} />
    </div>
  );
}

function Fact({ term, value, wide }: { term: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? 'fact-wide' : undefined}>
      <dt>{term}</dt>
      <dd>{value}</dd>
    </div>
  );
}
