import Button from '@atlaskit/button/new';
import { IssueKey } from '../components/IssueKey';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CaseLifecycle, LifecyclePage as Page, NamedState, ObservationSnapshot, PathSummary } from '../../../../shared/schemas/api';
import { Card } from '../components/Card';
import { LoadingRegion, SkeletonLine, useDelayed } from '../components/Loading';
import { StatusTag } from '../components/StatusTag';
import { api, type ApiRequestError } from '../services/api';
import { formatCount, formatDateTime, formatDuration, formatPercent } from '../utils/format';

export function LifecyclePage({ snapshot, groupId, scope }: { snapshot: ObservationSnapshot; groupId: string | null; scope: string }) {
  const [paths, setPaths] = useState<PathSummary | null>(null);
  return (
    <div className="stack">
      {paths && <CommonPaths paths={paths} scope={scope} />}
      <TaskList projectId={snapshot.projectId} jobId={snapshot.importJobId} groupId={groupId} scope={scope} sample={snapshot.sample} onPaths={setPaths} />
    </div>
  );
}

function CommonPaths({ paths, scope }: { paths: PathSummary; scope: string }) {
  return (
    <Card
      title="Most common lifecycles"
      subtitle={`Routes taken by ${formatCount(paths.completedCases)} completed ${paths.completedCases === 1 ? 'task' : 'tasks'} (${scope}). Tasks still open are left out because their route is unfinished.`}
    >
      {paths.variants.length === 0 ? (
        <p className="muted">No task was completed in this period.</p>
      ) : (
        <>
          <ol className="paths">
            {paths.variants.map((variant, index) => (
              <li key={index}>
                <PathChips path={variant.path} />
                <div className="path-facts">
                  <strong>{formatPercent(variant.share)}</strong>
                  <span className="muted">
                    {formatCount(variant.cases)} {variant.cases === 1 ? 'task' : 'tasks'}
                    {variant.cycleTimeSeconds && `, median ${formatDuration(variant.cycleTimeSeconds.median)} from start to finish`}
                  </span>
                </div>
              </li>
            ))}
          </ol>
          {paths.distinctPaths > paths.variants.length && (
            <p className="muted">{formatCount(paths.distinctPaths - paths.variants.length)} less common routes are not shown.</p>
          )}
        </>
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

function TaskList({ projectId, jobId, groupId, scope, sample, onPaths }: { projectId: string; jobId: string; groupId: string | null; scope: string; sample?: boolean; onPaths: (paths: PathSummary | null) => void }) {
  const [items, setItems] = useState<CaseLifecycle[]>([]);
  const [next, setNext] = useState<number | null>(0);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Pages for a tag the person has since left are dropped.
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
        if (page.paths) onPaths(page.paths);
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
    onPaths(null);
    void load(0);
  }, [load, jobId, onPaths]);

  return (
    <Card
      title="Each task's lifecycle"
      subtitle={`Newest first (${scope}). Each bar splits one task's own time, so bar lengths cannot be compared between tasks. Only tasks you have permission to see are listed.`}
    >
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
    </Card>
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
