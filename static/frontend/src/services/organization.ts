import { useCallback, useEffect, useState } from 'react';
import type { OrganizationContextResponse } from '../../../../shared/schemas/api';
import { api, type ApiRequestError } from './api';

/**
 * Teamwork Graph context is read live as the viewer and takes several seconds,
 * so it is fetched on request and kept for the rest of the visit.
 */
const cache = new Map<string, OrganizationContextResponse>();
const listeners = new Set<() => void>();

export function useOrganizationContext(projectId: string) {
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

  return { response, loading, error, load };
}

/** For tests. */
export function clearOrganizationCache(): void {
  cache.clear();
}
