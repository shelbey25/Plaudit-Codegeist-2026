import { useCallback, useEffect, useRef, useState } from 'react';
import type { ImportProgress, OverviewResponse } from '../../../../shared/schemas/api';
import { api, ApiRequestError } from '../services/api';

const POLL_MS = 2000;

export interface OverviewState {
  data: OverviewResponse | null;
  error: ApiRequestError | null;
  loading: boolean;
  refresh: () => Promise<void>;
  setImportJob: (job: ImportProgress) => void;
}

export const isRunning = (job: ImportProgress | null | undefined): boolean =>
  (job?.status === 'queued' || job?.status === 'running') && !job.stalled;

/** Loads a project's overview and follows a running import to its end. */
export function useOverview(projectId: string | undefined): OverviewState {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState<ApiRequestError | null>(null);
  const [loading, setLoading] = useState(true);
  // Answers for a project the user has since switched away from are dropped.
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const mine = (generation.current += 1);
    setLoading(true);
    try {
      const next = await api.overview(projectId);
      if (mine !== generation.current) return;
      setData(next);
      setError(null);
    } catch (cause) {
      if (mine !== generation.current) return;
      setData(null);
      setError(cause as ApiRequestError);
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, [projectId]);

  const setImportJob = useCallback((job: ImportProgress) => {
    setData((current) => (current && current.project.id === job.projectId ? { ...current, importJob: job } : current));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const running = isRunning(data?.importJob);
  const polledProject = data?.project.id;
  useEffect(() => {
    if (!running || !polledProject) return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const job = await api.progress(polledProject);
        if (stopped || !job) return;
        if (isRunning(job)) setImportJob(job);
        else await refresh();
      } catch {
        // A missed poll is harmless. The next one reports the current state.
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [running, polledProject, refresh, setImportJob]);

  return { data, error, loading, refresh, setImportJob };
}
