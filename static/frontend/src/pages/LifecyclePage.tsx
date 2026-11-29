import { useEffect, useId, useState } from 'react';
import type { Detour, GroupIndex, GroupKind, LifecycleGroup, LifecycleGroups, NamedState, ObservationSnapshot, PathSummary } from '../../../../shared/schemas/api';
import { Card } from '../components/Card';
import { Section } from '../components/Section';
import { WorkflowSections } from './WorkflowPage';
import { DataTable } from '../components/DataTable';
import { LoadingRegion, SkeletonLine, useDelayed } from '../components/Loading';
import { StatusTag } from '../components/StatusTag';
import { api, type ApiRequestError } from '../services/api';
import { formatCount, formatDuration, formatPercent } from '../utils/format';
import { repeatsWorkTypes } from '../utils/insights';

type GroupBy = GroupKind | 'none';
const KIND_LABEL: Record<GroupKind, { option: string; noun: string; plural: string; none: string }> = {
  tag: { option: 'Tag', noun: 'tag', plural: 'tags', none: 'have no tag' },
  type: { option: 'Work type', noun: 'work type', plural: 'work types', none: 'have no work type' },
  request_type: { option: 'Request type', noun: 'request type', plural: 'request types', none: 'have no request type' },
  component: { option: 'Component', noun: 'component', plural: 'components', none: 'have no component' },
};
const KIND_ORDER: GroupKind[] = ['tag', 'request_type', 'type', 'component'];

export function LifecyclePage({
  snapshot,
  groupId,
  scope,
  groups,
  onPick,
}: {
  snapshot: ObservationSnapshot;
  groupId: string | null;
  scope: string;
  /** Which tags, work types, request types, and components exist. Null for imports made before groups. */
  groups?: GroupIndex | null;
  /** Shows only that group's tasks on every tab. */
  onPick?: (groupId: string) => void;
}) {
  // A grouping that splits the work exactly as work types do would show the same groups twice under other names.
  const kinds = KIND_ORDER.filter((kind) => groups?.groups.some((g) => g.kind === kind) && !(groups && repeatsWorkTypes(groups, kind)));
  const [by, setBy] = useState<GroupBy>(kinds[0] ?? 'none');
  // A tag chosen above already narrows every tab, so there is nothing to group.
  if (groupId !== null || kinds.length === 0) {
    return (
      <div className="stack">
        <Slowdown projectId={snapshot.projectId} jobId={snapshot.importJobId} groupId={groupId} scope={scope} />
        <WorkflowSections snapshot={snapshot} filtered={groupId !== null} />
      </div>
    );
  }
  return (
    <div className="stack">
      <GroupByControl kinds={kinds} value={by} onChange={setBy} />
      {by === 'none' ? (
        <Slowdown projectId={snapshot.projectId} jobId={snapshot.importJobId} groupId={null} scope={scope} />
      ) : (
        <GroupedLifecycles projectId={snapshot.projectId} jobId={snapshot.importJobId} kind={by} onPick={onPick} />
      )}
      <WorkflowSections snapshot={snapshot} filtered={false} />
    </div>
  );
}

/** What slows work down for all tasks or one group, fetched on its own without reading any task. */
function Slowdown({ projectId, jobId, groupId, scope }: { projectId: string; jobId: string; groupId: string | null; scope: string }) {
  const [paths, setPaths] = useState<PathSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const waiting = useDelayed(paths === null && error === null);
  useEffect(() => {
    let stopped = false;
    setPaths(null);
    setError(null);
    api.routes(projectId, groupId).then(
      (next) => !stopped && setPaths(next),
      (cause: ApiRequestError) => !stopped && setError(cause.message),
    );
    return () => {
      stopped = true;
    };
  }, [projectId, jobId, groupId]);
  if (error) return <p className="muted">{error}</p>;
  if (!paths) {
    return waiting ? (
      <LoadingRegion label="Loading what slows work down">
        <CardSkeletonLines />
      </LoadingRegion>
    ) : null;
  }
  return <SlowdownCard paths={paths} scope={scope} />;
}

function CardSkeletonLines() {
  return (
    <div className="sk-card">
      <SkeletonLine size="heading" width="30%" />
      <SkeletonLine width="70%" />
      <SkeletonLine width="55%" />
    </div>
  );
}

function GroupByControl({ kinds, value, onChange }: { kinds: GroupKind[]; value: GroupBy; onChange: (by: GroupBy) => void }) {
  const name = useId();
  return (
    <fieldset className="segmented group-by">
      <legend className="field-label">Group tasks by</legend>
      {[...kinds, 'none' as const].map((kind) => (
        <label key={kind} className={value === kind ? 'segmented-on' : undefined}>
          <input type="radio" name={name} value={kind} checked={value === kind} onChange={() => onChange(kind)} />
          {kind === 'none' ? 'No grouping' : KIND_LABEL[kind].option}
        </label>
      ))}
    </fieldset>
  );
}

/** One card per kind: each group with how its tasks typically move, opening to the tasks themselves. */
/** How tasks with each tag, work type, request type, or component move: one closed row per group, largest first, like the other sections. */
function GroupedLifecycles({ projectId, jobId, kind, onPick }: { projectId: string; jobId: string; kind: GroupKind; onPick?: (groupId: string) => void }) {
  const [data, setData] = useState<LifecycleGroups | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    setData(null);
    setError(null);
    api.lifecycleGroups(projectId, kind).then(
      (next) => !stopped && setData(next),
      (cause: ApiRequestError) => !stopped && setError(cause.message),
    );
    return () => {
      stopped = true;
    };
  }, [projectId, jobId, kind]);

  const label = KIND_LABEL[kind];
  const groups = data ? [...data.groups].sort((a, b) => b.cases - a.cases || a.name.localeCompare(b.name)) : [];
  const slowest = Math.max(1, ...groups.map((g) => g.cycleTimeSeconds?.median ?? 0));

  return (
    <>
      <Section
        title={`Lifecycles by ${label.noun}`}
        description={`How tasks with each ${label.noun} move from start to finish, largest first. Open one for its figures. Times are elapsed, including nights, weekends, and waiting.`}
      >
        {error && <p className="muted">{error}</p>}
        {!data && !error && <GroupsLoading />}
        {data && groups.length === 0 && <p className="muted">No task has a {label.noun}.</p>}
        {groups.length > 0 && (
          <div className="lgroups fade-in">
            {groups.map((g) => (
              <Card key={g.id} title={g.name} summary={groupSummary(g)} subtitle={groupCounts(g)}>
                <GroupFacts group={g} slowest={slowest} onPick={onPick} />
              </Card>
            ))}
          </div>
        )}
        {data && groups.length > 0 && (
          <ul className="limitations muted">
            {data.ungrouped > 0 && <li>{`${formatCount(data.ungrouped)} of ${formatCount(data.total)} tasks ${label.none}${data.omitted > 0 ? ' shown here' : ''}.`}</li>}
            {kind !== 'type' && kind !== 'request_type' && <li>{`A task with several ${label.plural} is counted in each.`}</li>}
            {data.omitted > 0 && <li>{`${formatCount(data.omitted)} smaller ${label.plural} are not listed. Pick one under Show tasks with to see it.`}</li>}
          </ul>
        )}
      </Section>
      {data?.paths && <SlowdownCard paths={data.paths} scope="all tasks" />}
    </>
  );
}

/** One line a closed group answers with: how many, how long, and what slows it most. */
function groupSummary(g: LifecycleGroup): string {
  const tasks = `${formatCount(g.cases)} ${g.cases === 1 ? 'task' : 'tasks'}`;
  const time = g.cycleTimeSeconds ? `, median ${formatDuration(g.cycleTimeSeconds.median)} to finish` : ', none finished';
  const detour = g.costliestDetour ? `. Costliest detour: ${detourName(g.costliestDetour)}, ${againstUsual(g.costliestDetour.timesUsual).toLowerCase()}` : '';
  return `${tasks}${time}${detour}.`;
}

const groupCounts = (g: LifecycleGroup) =>
  `${formatCount(g.cases)} ${g.cases === 1 ? 'task' : 'tasks'}, ${formatCount(g.completed)} finished${g.reopened > 0 ? `, ${formatPercent(g.completed > 0 ? g.reopened / g.completed : 0)} reopened` : ''}`;

/** One group's figures, inside its row. */
function GroupFacts({ group: g, slowest, onPick }: { group: LifecycleGroup; slowest: number; onPick?: (groupId: string) => void }) {
  const c = g.cycleTimeSeconds;
  return (
    <div className="lgroup">
      <dl className="lgroup-facts">
        <div>
          <dt>Time to finish</dt>
          <dd>
            {c ? (
              <span className="lgroup-time">
                <span className="lgroup-track" aria-hidden="true">
                  <span className="bar-fill" style={{ width: `${(c.median / slowest) * 100}%` }} />
                </span>
                <strong>{formatDuration(c.median)}</strong>
                <span className="muted">median, 1 in 10 over {formatDuration(c.p90)}</span>
              </span>
            ) : (
              <span className="muted">None finished in this period</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Where time goes</dt>
          <dd className="lgroup-where">
            {g.timeByStatus.length === 0 ? (
              <span className="muted">Unknown</span>
            ) : (
              g.timeByStatus.slice(0, 3).map((s) => (
                <span key={s.state.name} className="lgroup-share">
                  <StatusTag {...s.state} />
                  <strong>{formatPercent(s.share)}</strong>
                </span>
              ))
            )}
          </dd>
        </div>
        {g.commonPath && (
          <div>
            <dt>Usual route</dt>
            <dd>
              <PathChips path={g.commonPath.path} />
              <span className="muted">{formatPercent(g.commonPath.share)} of finished tasks</span>
            </dd>
          </div>
        )}
        {g.costliestDetour && (
          <div>
            <dt>Costliest detour</dt>
            <dd>
              <span>
                <strong>{detourName(g.costliestDetour)}</strong>
                <span className="muted">{`: ${formatPercent(g.costliestDetour.share)} of finished tasks, ${againstUsual(g.costliestDetour.timesUsual).toLowerCase()}`}</span>
              </span>
            </dd>
          </div>
        )}
      </dl>
      {onPick && (
        <p className="list-hint">
          <button type="button" className="link-button" onClick={() => onPick(g.id)}>
            Show only these tasks on every tab
          </button>
        </p>
      )}
    </div>
  );
}

function GroupsLoading() {
  const show = useDelayed(true);
  if (!show) return null;
  return (
    <LoadingRegion label="Loading lifecycles by group">
      <div className="sk-rows">
        {[0, 1, 2].map((i) => (
          <div key={i} className="sk-card lgroup">
            <SkeletonLine size="heading" width={`${30 + i * 8}%`} />
            <SkeletonLine width="70%" />
            <SkeletonLine width="55%" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}

/** Matches MIN_DETOUR_CASES on the server. */
const MIN_DETOUR_TASKS = 5;

const detourName = (d: Detour) => (d.kind === 'extra' ? d.state.name : d.state.category === 'done' ? `Reopened after ${d.state.name}` : `${d.state.name} again`);
const detourMeaning = (d: Detour) => (d.kind === 'extra' ? 'Not on the usual route' : d.state.category === 'done' ? 'Finished, then reopened' : 'A second time, with only usual steps between');
/** How a median compares with the usual route's, in words. */
function againstUsual(times: number | null): string {
  if (times === null) return 'Unknown';
  if (times >= 1.95) return `${Math.round(times * 10) / 10} times as long`;
  if (times >= 1.05) return `${Math.round((times - 1) * 100)}% longer`;
  if (times > 0.95) return 'About as long';
  return `${Math.round((1 - times) * 100)}% shorter`;
}

/**
 * What slows work down: the usual route and how long it takes, then each detour
 * from it with how many tasks took it and how much longer they took. Costliest
 * first, so the first row answers the question.
 */
function SlowdownCard({ paths, scope }: { paths: PathSummary; scope: string }) {
  const usual = paths.variants[0];
  const top = paths.detours?.[0];
  const tasks = `${formatCount(paths.completedCases)} finished ${paths.completedCases === 1 ? 'task' : 'tasks'}`;
  return (
    <Card
      title="What slows work down"
      subtitle={`Detours from the usual route, for ${tasks} (${scope}). A task can take more than one detour, so the groups overlap. Tasks still open are left out because their route is unfinished.`}
    >
      {!usual ? (
        <p className="muted">No task was completed in this period.</p>
      ) : !paths.detours ? (
        <p className="muted">Import again to see what slows work down. This import was made before it existed.</p>
      ) : (
        <div className="stack slowdown">
          <p className="slowdown-answer">
            {`${formatPercent(usual.share)} of finished tasks take the usual route${usual.cycleTimeSeconds ? ` and finish in a median of ${formatDuration(usual.cycleTimeSeconds.median)}` : ''}. `}
            {top
              ? `The costliest detour is ${detourName(top)}: ${formatPercent(top.share)} of tasks ${top.kind === 'extra' ? 'go through it' : top.state.category === 'done' ? 'are reopened' : 'go through it again'}, and they take ${againstUsual(top.timesUsual).toLowerCase()}.`
              : 'No detour was taken often enough to compare.'}
          </p>
          <div className="slowdown-usual">
            <span className="slowdown-usual-label">Usual route</span>
            <PathChips path={usual.path} />
          </div>
          {paths.detours.length > 0 ? (
            <DataTable
              label="Detours from the usual route"
              rows={paths.detours}
              rowKey={(d) => `${d.kind}:${d.state.name}`}
              stack="medium"
              pageSize={10}
              columns={[
                {
                  key: 'detour',
                  label: 'Detour',
                  heading: true,
                  cell: (d) => (
                    <span className="slowdown-detour">
                      <span>{detourName(d)}</span> <span className="muted slowdown-meaning">{detourMeaning(d)}</span>
                    </span>
                  ),
                },
                { key: 'tasks', label: 'Tasks that took it', numeric: true, cell: (d) => `${formatPercent(d.share)} (${formatCount(d.cases)})` },
                { key: 'median', label: 'Median, start to finish', numeric: true, cell: (d) => (d.cycleTimeSeconds ? formatDuration(d.cycleTimeSeconds.median) : 'Unknown') },
                { key: 'against', label: 'Against the usual route', numeric: true, cell: (d) => againstUsual(d.timesUsual) },
              ]}
            />
          ) : (
            <p className="muted">{`Almost every task takes the usual route: no detour was taken by ${MIN_DETOUR_TASKS} or more tasks.`}</p>
          )}
          {(paths.rareDetours ?? 0) > 0 && (
            <p className="muted">{`${formatCount(paths.rareDetours!)} rarer ${paths.rareDetours === 1 ? 'detour, taken' : 'detours, each taken'} by fewer than ${MIN_DETOUR_TASKS} tasks, ${paths.rareDetours === 1 ? 'is' : 'are'} not shown.`}</p>
          )}
        </div>
      )}
    </Card>
  );
}

function PathChips({ path }: { path: NamedState[] }) {
  return (
    <div className="path">
      {path.map((state, index) => (
        <span key={index} className="path-step">
          {index > 0 && <span aria-hidden="true" className="path-arrow">→</span>}
          <StatusTag {...state} />
        </span>
      ))}
    </div>
  );
}
