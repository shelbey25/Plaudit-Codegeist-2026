import Button from '@atlaskit/button/new';
import { IssueKey } from '../components/IssueKey';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { CaseLifecycle, Detour, GroupIndex, GroupKind, LifecycleGroup, LifecycleGroups, LifecyclePage as Page, NamedState, ObservationSnapshot, PathSummary } from '../../../../shared/schemas/api';
import { Card } from '../components/Card';
import { WorkflowSections } from './WorkflowPage';
import { DataTable } from '../components/DataTable';
import { LoadingRegion, SkeletonLine, useDelayed } from '../components/Loading';
import { StatusTag } from '../components/StatusTag';
import { api, type ApiRequestError } from '../services/api';
import { formatCount, formatDateTime, formatDuration, formatPercent } from '../utils/format';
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
  const [paths, setPaths] = useState<PathSummary | null>(null);
  // A tag chosen above already narrows every tab, so its tasks are listed one by one.
  if (groupId !== null || kinds.length === 0) {
    return (
      <div className="stack">
        {paths && <SlowdownCard paths={paths} scope={scope} />}
        <TaskList projectId={snapshot.projectId} jobId={snapshot.importJobId} groupId={groupId} scope={scope} sample={snapshot.sample} onPaths={setPaths} />
        <WorkflowSections snapshot={snapshot} filtered={groupId !== null} />
      </div>
    );
  }
  return (
    <div className="stack">
      <GroupByControl kinds={kinds} value={by} onChange={setBy} />
      {by === 'none' ? (
        <>
          {paths && <SlowdownCard paths={paths} scope={scope} />}
          <TaskList projectId={snapshot.projectId} jobId={snapshot.importJobId} groupId={null} scope={scope} sample={snapshot.sample} onPaths={setPaths} />
        </>
      ) : (
        <GroupedLifecycles projectId={snapshot.projectId} jobId={snapshot.importJobId} kind={by} sample={snapshot.sample} onPick={onPick} />
      )}
      <WorkflowSections snapshot={snapshot} filtered={false} />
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

type Sort = 'tasks' | 'slowest';

/** One card per kind: each group with how its tasks typically move, opening to the tasks themselves. */
function GroupedLifecycles({ projectId, jobId, kind, sample, onPick }: { projectId: string; jobId: string; kind: GroupKind; sample?: boolean; onPick?: (groupId: string) => void }) {
  const [data, setData] = useState<LifecycleGroups | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>('tasks');
  const [open, setOpen] = useState<string | null>(null);
  const sortName = useId();

  useEffect(() => {
    let stopped = false;
    setData(null);
    setError(null);
    setOpen(null);
    api.lifecycleGroups(projectId, kind).then(
      (next) => !stopped && setData(next),
      (cause: ApiRequestError) => !stopped && setError(cause.message),
    );
    return () => {
      stopped = true;
    };
  }, [projectId, jobId, kind]);

  const label = KIND_LABEL[kind];
  const median = (g: LifecycleGroup) => g.cycleTimeSeconds?.median ?? -1;
  const shown = data ? [...data.groups].sort((a, b) => (sort === 'slowest' ? median(b) - median(a) : b.cases - a.cases) || a.name.localeCompare(b.name)) : [];
  const slowest = Math.max(1, ...shown.map((g) => g.cycleTimeSeconds?.median ?? 0));

  return (
    <>
      <Card
        title={`Lifecycles by ${label.noun}`}
        subtitle={`How tasks with each ${label.noun} move from start to finish. Open one to see its tasks. Times are elapsed, including nights, weekends, and waiting.`}
      >
        {error && <p className="muted">{error}</p>}
        {!data && !error && <GroupsLoading />}
        {data && data.groups.length === 0 && <p className="muted">No task has a {label.noun}.</p>}
        {data && data.groups.length > 1 && (
          <fieldset className="segmented group-sort">
            <legend className="visually-hidden">Order</legend>
            {(
              [
                ['tasks', 'Most tasks'],
                ['slowest', 'Slowest to finish'],
              ] as const
            ).map(([value, text]) => (
              <label key={value} className={sort === value ? 'segmented-on' : undefined}>
                <input type="radio" name={sortName} value={value} checked={sort === value} onChange={() => setSort(value)} />
                {text}
              </label>
            ))}
          </fieldset>
        )}
        {data && data.groups.length > 0 && (
          <ul className="lgroups fade-in">
            {shown.map((g) => (
              <GroupRow
                key={g.id}
                group={g}
                slowest={slowest}
                open={open === g.id}
                onToggle={() => setOpen(open === g.id ? null : g.id)}
                projectId={projectId}
                jobId={jobId}
                sample={sample}
                onPick={onPick}
              />
            ))}
          </ul>
        )}
        {data && data.groups.length > 0 && (
          <ul className="limitations muted">
            {data.ungrouped > 0 && <li>{`${formatCount(data.ungrouped)} of ${formatCount(data.total)} tasks ${label.none}${data.omitted > 0 ? ' shown here' : ''}.`}</li>}
            {kind !== 'type' && kind !== 'request_type' && <li>{`A task with several ${label.plural} is counted in each.`}</li>}
            {data.omitted > 0 && <li>{`${formatCount(data.omitted)} smaller ${label.plural} are not shown. Pick one under Show tasks with to see it.`}</li>}
          </ul>
        )}
      </Card>
      {data?.paths && <SlowdownCard paths={data.paths} scope="all tasks" />}
    </>
  );
}

function GroupRow({
  group: g,
  slowest,
  open,
  onToggle,
  projectId,
  jobId,
  sample,
  onPick,
}: {
  group: LifecycleGroup;
  slowest: number;
  open: boolean;
  onToggle: () => void;
  projectId: string;
  jobId: string;
  sample?: boolean;
  onPick?: (groupId: string) => void;
}) {
  const body = useId();
  const c = g.cycleTimeSeconds;
  return (
    <li className="lgroup">
      <div className="lgroup-head">
        <h3 className="lgroup-title">
          <button type="button" className="disclosure-toggle" aria-expanded={open} aria-controls={body} onClick={onToggle}>
            <span className="disclosure-chevron" aria-hidden="true" />
            {g.name}
          </button>
        </h3>
        <span className="muted">
          {formatCount(g.cases)} {g.cases === 1 ? 'task' : 'tasks'}, {formatCount(g.completed)} finished{g.reopened > 0 ? `, ${formatPercent(g.completed > 0 ? g.reopened / g.completed : 0)} reopened` : ''}
        </span>
      </div>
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
      <div id={body} hidden={!open}>
        {open && (
          <div className="lgroup-tasks">
            {onPick && (
              <p className="list-hint">
                <button type="button" className="link-button" onClick={() => onPick(g.id)}>
                  Show only these tasks on every tab
                </button>
              </p>
            )}
            <TaskItems projectId={projectId} jobId={jobId} groupId={g.id} sample={sample} />
          </div>
        )}
      </div>
    </li>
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

/** Pages of tasks for a group, or for all tasks, newest first. */
function useTaskPages(projectId: string, jobId: string, groupId: string | null, onPaths?: (paths: PathSummary | null) => void) {
  const [items, setItems] = useState<CaseLifecycle[]>([]);
  const [next, setNext] = useState<number | null>(0);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Pages for a group the person has since left are dropped.
  const generation = useRef(0);

  const load = useCallback(
    async (offset: number) => {
      const mine = generation.current;
      setLoading(true);
      setError(null);
      try {
        const page: Page = await api.lifecycles(projectId, groupId, offset);
        if (mine !== generation.current) return;
        setItems((current) => (offset === 0 ? page.items : [...current, ...page.items]));
        setNext(page.nextOffset);
        setTotal(page.total);
        if (page.paths) onPaths?.(page.paths);
      } catch (cause) {
        if (mine === generation.current) setError((cause as ApiRequestError).message);
      } finally {
        if (mine === generation.current) setLoading(false);
      }
    },
    [projectId, groupId, onPaths],
  );

  useEffect(() => {
    generation.current += 1;
    setItems([]);
    setNext(null);
    setTotal(null);
    onPaths?.(null);
    void load(0);
  }, [load, jobId, onPaths]);

  return { items, next, total, loading, error, load };
}

function TaskList({ projectId, jobId, groupId, scope, sample, onPaths }: { projectId: string; jobId: string; groupId: string | null; scope: string; sample?: boolean; onPaths: (paths: PathSummary | null) => void }) {
  const pages = useTaskPages(projectId, jobId, groupId, onPaths);
  return (
    <Card
      title="Each task's lifecycle"
      // The evidence behind the figures above, so it waits until asked for.
      summary={`Every task, newest first (${scope}), with how long each step took.`}
      subtitle={`Newest first (${scope}). Each bar splits one task's own time, so bar lengths cannot be compared between tasks. Only tasks you have permission to see are listed.`}
    >
      <TaskPages pages={pages} sample={sample} />
    </Card>
  );
}

/** A group's own tasks, inside its row. */
function TaskItems({ projectId, jobId, groupId, sample }: { projectId: string; jobId: string; groupId: string; sample?: boolean }) {
  const pages = useTaskPages(projectId, jobId, groupId);
  return <TaskPages pages={pages} sample={sample} />;
}

function TaskPages({ pages, sample }: { pages: ReturnType<typeof useTaskPages>; sample?: boolean }) {
  const { items, next, total, loading, error, load } = pages;
  return (
    <>
      <ul className="legend" aria-label="Bar colors">
        <li><span className="swatch seg-todo" />To do</li>
        <li><span className="swatch seg-in_progress" />In progress</li>
        <li><span className="swatch seg-done" />Done, before being reopened</li>
        <li><span className="swatch seg-unknown" />Unknown</li>
      </ul>
      {error && <p className="muted">{error}</p>}
      {!loading && !error && items.length === 0 && next === null && <p className="muted">No tasks to show.</p>}
      <ul className="lives">
        {items.map((item) => <TaskLifecycle key={item.caseKey} item={item} sample={sample} />)}
      </ul>
      {loading && items.length === 0 && <LivesLoading />}
      {next !== null && items.length > 0 && (
        <Button isLoading={loading} onClick={() => void load(next)}>
          Load more{total !== null ? ` (${formatCount(Math.min(next, total))} of ${formatCount(total)} read)` : ''}
        </Button>
      )}
    </>
  );
}

function TaskLifecycle({ item, sample }: { item: CaseLifecycle; sample?: boolean }) {
  const timed = item.steps.filter((step) => step.seconds !== null && step.seconds > 0);
  const sum = timed.reduce((total, step) => total + step.seconds!, 0);
  return (
    <li className="life">
      <div className="life-head">
        <IssueKey caseKey={item.caseKey} sample={sample} />
        <span className="muted">
          {item.caseType && `${item.caseType}, `}started {formatDateTime(item.createdAt)}
          {item.completedAt ? `, finished ${formatDateTime(item.completedAt)}` : ', still open'}
          {item.reopened && ', was reopened'}
        </span>
        <strong className="life-total">{item.totalSeconds === null ? 'Time unknown' : `${formatDuration(item.totalSeconds)}${item.completedAt ? '' : ' so far'}`}</strong>
      </div>
      {sum > 0 && (
        <div className="life-bar" aria-hidden="true">
          {timed.map((step, index) => (
            <span key={index} className={`seg seg-${step.state.category}`} style={{ flexGrow: step.seconds! / sum }} title={`${step.state.name}: ${formatDuration(step.seconds!)}`} />
          ))}
        </div>
      )}
      <ol className="life-steps">
        {item.steps.map((step, index) => (
          <li key={index} className="path-step">
            {index > 0 && <span aria-hidden="true" className="path-arrow">→</span>}
            <StatusTag {...step.state} />
            <span className="muted">
              {step.seconds !== null ? `${formatDuration(step.seconds)}${step.ongoing ? ' so far' : ''}` : index === item.steps.length - 1 ? '' : 'time unknown'}
            </span>
          </li>
        ))}
      </ol>
      {!item.reliable && <p className="muted">This task's recorded history contradicts itself, so some times are left out.</p>}
      {item.tags.length > 0 && <p className="muted">Tags: {item.tags.join(', ')}</p>}
    </li>
  );
}

/** The first tasks, before they arrive: rows in the shape of a lifecycle. */
function LivesLoading() {
  const show = useDelayed(true);
  if (!show) return null;
  return (
    <LoadingRegion label="Loading tasks">
      <div className="sk-rows">
        {[0, 1, 2].map((i) => (
          <div key={i} className="sk-card">
            <SkeletonLine width={`${40 + i * 12}%`} />
            <SkeletonLine size="heading" width="100%" />
            <SkeletonLine size="small" width={`${70 - i * 10}%`} />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
