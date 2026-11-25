import { useEffect, useState } from 'react';
import type { GroupDetail } from '../../../../shared/schemas/api';
import { api, type ApiRequestError } from '../services/api';

export interface GroupState {
  detail: GroupDetail | null;
  error: string | null;
}

/** Results for one tag. A new import or project invalidates them. */
export function useGroup(projectId: string | undefined, groupId: string | null, importJobId: string | undefined): GroupState {
  const [state, setState] = useState<GroupState>({ detail: null, error: null });
  useEffect(() => {
    setState({ detail: null, error: null });
    if (!projectId || !groupId) return;
    let stopped = false;
    api.group(projectId, groupId).then(
      (detail) => !stopped && setState({ detail, error: null }),
      (cause: ApiRequestError) => !stopped && setState({ detail: null, error: cause.message }),
    );
    return () => {
      stopped = true;
    };
  }, [projectId, groupId, importJobId]);
  return state;
}
