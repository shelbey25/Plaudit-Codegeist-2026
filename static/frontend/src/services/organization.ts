import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrganizationContextResponse } from '../../../../shared/schemas/api';
import { api, type ApiRequestError } from './api';

/**
 * Teamwork Graph context is read live as the viewer and takes several seconds, so it is fetched once, when
 * the Organization tab first opens or someone asks, and kept for the rest of the visit.
 */
const cache = new Map<string, OrganizationContextResponse>();
const listeners = new Set<() => void>();

/** With auto, reads once on first use, unless the visit already has it. */
export function useOrganizationContext(projectId: string, auto = false) {
  const [response, setResponse] = useState(() => cache.get(projectId) ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const update = () => setResponse(cache.get(projectId) ?? null);
    update();
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, [projectId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      cache.set(projectId, await api.organization(projectId));
      for (const listener of listeners) listener();
    } catch (cause) {
      setError((cause as ApiRequestError).message);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const tried = useRef(false);
  useEffect(() => {
    if (!auto || tried.current || cache.has(projectId)) return;
    tried.current = true;
    void load();
  }, [auto, projectId, load]);

  return { response, loading, error, load };
}

/** For tests. */
export function clearOrganizationCache(): void {
  cache.clear();
}
