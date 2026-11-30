import { useEffect, useId, useState } from 'react';
import type { Detour, GroupIndex, GroupKind, LifecycleGroup, LifecycleGroups, NamedState, ObservationSnapshot, PathSummary } from '../../../../shared/schemas/api';
import { Disclosure } from '../components/Section';
import { WorkflowSections } from './WorkflowPage';
import { DataTable } from '../components/DataTable';
import { LoadingRegion, SkeletonLine, useDelayed } from '../components/Loading';
import { StatusTag } from '../components/StatusTag';
import { api, type ApiRequestError } from '../services/api';
import { formatCount, formatDuration, formatPercent } from '../utils/format';
import { repeatsWorkTypes } from '../utils/insights';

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
  /** Shows only that group's work items on every tab. */
  onPick?: (groupId: string) => void;
}) {
  // A grouping that splits the work exactly as work types do would show the same groups twice under other names.
  const kinds = KIND_ORDER.filter((kind) => groups?.groups.some((g) => g.kind === kind) && !(groups && repeatsWorkTypes(groups, kind)));
  const [by, setBy] = useState<GroupKind | undefined>(kinds[0]);
  const nouns = kinds.map((kind) => KIND_LABEL[kind].noun);
  const listed = nouns.length > 1 ? `${nouns.slice(0, -1).join(', ')}, or ${nouns[nouns.length - 1]}` : nouns[0];
  return (
    <div className="stack sections">
      {/* A tag chosen above already narrows every tab, so there is nothing to group. */}
      {groupId === null && by && (
        <Disclosure lazy title="Common lifecycles" description={`How each ${listed} moves from start to finish.`}>
          <div className="stack">
            {kinds.length > 1 && <GroupByControl kinds={kinds} value={by} onChange={setBy} />}
            <GroupedLifecycles projectId={snapshot.projectId} jobId={snapshot.importJobId} kind={by} onPick={onPick} />
          </div>
        </Disclosure>
      )}
      {/* For the work items shown, whichever are chosen above. Fetched only once opened. */}
      <Disclosure lazy title="What slows work down" description="Where work leaves the usual route, and what it costs.">
        <Slowdown projectId={snapshot.projectId} jobId={snapshot.importJobId} groupId={groupId} scope={scope} />
      </Disclosure>
      <WorkflowSections snapshot={snapshot} filtered={groupId !== null} />
    </div>
  );
}

/** What slows work down for all work items or one group, fetched on its own without reading any work item. */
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
  return <SlowdownBody paths={paths} scope={scope} />;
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

function GroupByControl({ kinds, value, onChange }: { kinds: GroupKind[]; value: GroupKind; onChange: (by: GroupKind) => void }) {
  const name = useId();
  return (
    <fieldset className="segmented group-by">
      <legend className="field-label">Group by</legend>
      {kinds.map((kind) => (
        <label key={kind} className={value === kind ? 'segmented-on' : undefined}>
          <input type="radio" name={name} value={kind} checked={value === kind} onChange={() => onChange(kind)} />
          {KIND_LABEL[kind].option}
        </label>
      ))}
    </fieldset>
  );
}

/** Each group of one kind, with how its work items typically move. */
/** Every group's figures in full, largest first, inside the one closed Lifecycles section. */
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
      {error && <p className="muted">{error}</p>}
      {!data && !error && <GroupsLoading />}
      {data && groups.length === 0 && <p className="muted">No work item has a {label.noun}.</p>}
      {groups.length > 0 && (
        <div className="lgroups fade-in">
          {groups.map((g) => (
            <section key={g.id} className="lgroup" aria-label={g.name}>
              <div className="lgroup-head">
                <h3 className="lgroup-title">{g.name}</h3>
                <span className="muted">{groupCounts(g)}</span>
              </div>
              <GroupFacts group={g} slowest={slowest} onPick={onPick} />
            </section>
          ))}
        </div>
      )}
      {data && groups.length > 0 && (
        <ul className="limitations muted">
          {data.ungrouped > 0 && <li>{`${formatCount(data.ungrouped)} of ${formatCount(data.total)} work items ${label.none}${data.omitted > 0 ? ' shown here' : ''}.`}</li>}
          {kind !== 'type' && kind !== 'request_type' && <li>{`A work item with several ${label.plural} counts in each.`}</li>}
          {data.omitted > 0 && <li>{`${formatCount(data.omitted)} smaller ${label.plural} are not listed. Use Filter to see one.`}</li>}
        </ul>
      )}
    </>
  );
}

const groupCounts = (g: LifecycleGroup) =>
  `${formatCount(g.cases)} ${g.cases === 1 ? 'work item' : 'work items'}, ${formatCount(g.completed)} finished${g.reopened > 0 ? `, ${formatPercent(g.completed > 0 ? g.reopened / g.completed : 0)} reopened` : ''}`;

/** One group's figures. */
function GroupFacts({ group: g, slowest, onPick }: { group: LifecycleGroup; slowest: number; onPick?: (groupId: string) => void }) {
  const c = g.cycleTimeSeconds;
  return (
    <>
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
              <span className="muted">{formatPercent(g.commonPath.share)} of finished</span>
            </dd>
          </div>
        )}
        {g.costliestDetour && (
          <div>
            <dt>Costliest detour</dt>
            <dd>
              <span>
                <strong>{detourName(g.costliestDetour)}</strong>
                <span className="muted">{`: ${formatPercent(g.costliestDetour.share)} of finished, ${againstUsual(g.costliestDetour.timesUsual).toLowerCase()}`}</span>
              </span>
            </dd>
          </div>
        )}
      </dl>
      {onPick && (
        <p className="list-hint">
          <button type="button" className="link-button" onClick={() => onPick(g.id)}>
            Filter to {g.name}
          </button>
        </p>
      )}
    </>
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
const detourMeaning = (d: Detour) => (d.kind === 'extra' ? 'Extra step' : d.state.category === 'done' ? 'Reopened' : 'Repeated step');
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
 * from it with how many work items took it and how much longer they took. Costliest
 * first, so the first row answers the question.
 */
function SlowdownBody({ paths, scope }: { paths: PathSummary; scope: string }) {
  const usual = paths.variants[0];
  const top = paths.detours?.[0];
  const note = `${formatCount(paths.completedCases)} finished work items (${scope}). One item can take several detours. Open items are left out.`;
  return (
    <>
      {!usual ? (
        <p className="muted">Nothing was finished in this period.</p>
      ) : !paths.detours ? (
        <p className="muted">Import again to see what slows work down. This import was made before it existed.</p>
      ) : (
        <div className="stack slowdown">
          <p className="slowdown-answer">
            {`${formatPercent(usual.share)} of finished work takes the usual route${usual.cycleTimeSeconds ? `, a median of ${formatDuration(usual.cycleTimeSeconds.median)}` : ''}. `}
            {top
              ? `The costliest detour is ${detourName(top)}: ${formatPercent(top.share)} ${top.kind === 'extra' ? 'go through it' : top.state.category === 'done' ? 'are reopened' : 'go through it again'} and take ${againstUsual(top.timesUsual).toLowerCase()}.`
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
                { key: 'tasks', label: 'Share that took it', numeric: true, cell: (d) => `${formatPercent(d.share)} (${formatCount(d.cases)})` },
                { key: 'median', label: 'Median to finish', numeric: true, cell: (d) => (d.cycleTimeSeconds ? formatDuration(d.cycleTimeSeconds.median) : 'Unknown') },
                { key: 'against', label: 'Against usual', numeric: true, cell: (d) => againstUsual(d.timesUsual) },
              ]}
            />
          ) : (
            <p className="muted">{`Almost everything takes the usual route: no detour was taken ${MIN_DETOUR_TASKS} or more times.`}</p>
          )}
          {(paths.rareDetours ?? 0) > 0 && (
            <p className="muted">{`${formatCount(paths.rareDetours!)} rarer ${paths.rareDetours === 1 ? 'detour' : 'detours'} (under ${MIN_DETOUR_TASKS} work items each) not shown.`}</p>
          )}
          <p className="muted">{note}</p>
        </div>
      )}
    </>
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
