import type { ImportProgress, ObservationSnapshot, OverviewResponse, SimulationReadiness } from '../../../../shared/schemas/api';
import { ACTIVITY_MISSING, BreakdownCards, ConversationCard, LoggedWorkCard, ServiceTargetsCard } from '../components/ActivityPanel';
import { Card } from '../components/Card';
import { BacklogCard, WeeklyFlowCard } from '../components/FlowCharts';
import { OrganizationPanel } from '../components/OrganizationPanel';
import { Guide } from '../components/Guide';
import { OverviewSummary } from '../components/OverviewSummary';
import { QualityPanel } from '../components/QualityPanel';
import { Disclosure, Section } from '../components/Section';
import { StateDurationsCard } from '../components/StateDurations';
import { StatTile } from '../components/StatTile';
import { formatCount, formatDate, formatDateTime, formatDuration, formatPercent } from '../utils/format';
import { backlogTrend, hasSeriousWarnings, weeklyRates } from '../utils/insights';

/**
 * Answer first, then evidence, then detail: a summary, four headline figures,
 * sections in the order people ask about work, and detail on request.
 */
export function OverviewPage({
  snapshot,
  job,
  monitoring,
  scope,
  readiness,
  canAdminister,
  onTest,
  onLoadSample,
}: {
  snapshot: ObservationSnapshot;
  job: ImportProgress | null;
  monitoring: OverviewResponse['monitoring'];
  scope: string | null;
  readiness: SimulationReadiness | undefined;
  canAdminister: boolean;
  /** Opens the Simulate tab at its start, where a technology is described or a blank form begun. */
  onTest: () => void;
  onLoadSample: () => void;
}) {
  const { totals, coverage, cycleTimeSeconds: cycle, activity } = snapshot;
  const rates = weeklyRates(snapshot.weekly);
  const trend = backlogTrend(snapshot.weekly);
  return (
    <div className="stack overview">
      {readiness?.ready !== false && <Guide />}
      <OverviewSummary snapshot={snapshot} scope={scope} readiness={readiness} canAdminister={canAdminister} onTest={onTest} onLoadSample={onLoadSample} />

      <div className="tiles tiles-4">
        <StatTile label="Time to finish" value={cycle ? formatDuration(cycle.median) : 'Unknown'} note={cycle ? `Median. 1 in 10 take over ${formatDuration(cycle.p90)}` : 'No issue was completed'} />
        <StatTile
          label="Finished per week"
          value={rates ? formatCount(Math.round(rates.completed)) : 'Unknown'}
          note={rates ? `${formatCount(Math.round(rates.created))} created per week, over ${formatCount(rates.weeks)} full ${rates.weeks === 1 ? 'week' : 'weeks'}` : 'No full week was observed'}
        />
        <StatTile
          label="Open at the end"
          value={formatCount(totals.openAtWindowEnd)}
          note={!trend ? 'Too few full weeks for a trend' : `Last full week ${formatCount(trend.to)}, ${trend.weeks === 1 ? 'the week' : `${formatCount(trend.weeks)} weeks`} before ${formatCount(trend.from)}`}
        />
        <StatTile
          label="Reopened"
          value={totals.casesCompleted > 0 ? formatPercent(totals.casesReopened / totals.casesCompleted) : formatCount(totals.casesReopened)}
          note={`${formatCount(totals.casesReopened)} of ${formatCount(totals.casesCompleted)} finished issues`}
        />
      </div>

      <Section title="How work flows" description="Issues created and finished each week, and how many were still open at the end of each week.">
        <div className="grid-2">
          <WeeklyFlowCard weekly={snapshot.weekly} />
          <BacklogCard weekly={snapshot.weekly} />
        </div>
      </Section>

      <Section title="Where time goes" description="Elapsed time in each open status, beside the hands-on work people logged there. The gap between them is mostly waiting.">
        <div className="grid-2">
          <StateDurationsCard states={snapshot.states} />
          {activity ? <LoggedWorkCard activity={activity} /> : <Card title="Where logged work happens"><p className="muted">{ACTIVITY_MISSING}</p></Card>}
        </div>
      </Section>

      <Section title="Requests and responses" description="How quickly requesters hear back, how much back and forth there is, and service targets.">
        {activity ? (
          <div className="grid-2">
            <ConversationCard activity={activity} />
            <ServiceTargetsCard activity={activity} />
          </div>
        ) : (
          <Card title="Responses and replies">
            <p className="muted">{ACTIVITY_MISSING}</p>
          </Card>
        )}
      </Section>

      <Section title="Teams and goals" description="Context from Atlassian, set beside what the history shows.">
        <OrganizationPanel projectId={snapshot.projectId} />
      </Section>

      <Disclosure title="Breakdowns" description="Issues by work type, ending, link, request type, and component.">
        <BreakdownCards activity={activity} caseTypes={snapshot.caseTypes} />
      </Disclosure>

      <Disclosure title="About this data" description="Where these figures come from, what is missing, and what limits them." defaultOpen={hasSeriousWarnings(snapshot)}>
        <div className="grid-2">
          <Card title="Source">
            <dl className="facts facts-list">
              {snapshot.sample && <Fact term="History" value="Sample history Plaudit generated, not this project's Jira" />}
              <Fact term="Observed period" value={`${formatDate(snapshot.window.from)} to ${formatDate(snapshot.window.to)}`} />
              <Fact term="Activity recorded on" value={`${formatCount(coverage.activeDays)} of ${formatCount(coverage.windowDays)} days`} />
              <Fact term={scope ? 'Issues imported, whole project' : 'Issues imported'} value={job?.jobId === snapshot.importJobId ? formatCount(job.importedCases) : 'See latest import'} />
              <Fact term="Issues observed" value={formatCount(totals.cases)} />
              <Fact term="Status changes" value={formatCount(totals.transitions)} />
              <Fact term="Events in total" value={formatCount(totals.events)} />
              <Fact term="Reassignments" value={formatCount(totals.assignmentChanges)} />
              <Fact term="People active" value={formatCount(totals.distinctActors)} />
              <Fact term="Last synchronized" value={formatDateTime(snapshot.generatedAt)} />
              <Fact term="Monitoring" value={monitoring.message} />
            </dl>
          </Card>
          <QualityPanel quality={snapshot.quality} />
        </div>
      </Disclosure>
    </div>
  );
}

function Fact({ term, value }: { term: string; value: string }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{value}</dd>
    </div>
  );
}
