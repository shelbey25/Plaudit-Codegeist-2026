import { invoke } from '@forge/bridge';
import type {
  ApiError,
  ApiResult,
  GroupDetail,
  ImportProgress,
  LifecyclePage,
  OverviewResponse,
  ProjectSummary,
  RecentTransition,
  StartImportInput,
} from '../../../../shared/schemas/api';

export class ApiRequestError extends Error {
  constructor(readonly error: ApiError) {
    super(error.message);
    this.name = 'ApiRequestError';
  }
}

async function call<T>(name: string, payload: Record<string, unknown> = {}): Promise<T> {
  let result: ApiResult<T>;
  try {
    result = (await invoke(name, payload)) as ApiResult<T>;
  } catch {
    throw new ApiRequestError({ code: 'INTERNAL', message: 'Plaudit could not reach its backend. Reload the page to try again.' });
  }
  if (!result?.ok) {
    throw new ApiRequestError(result?.error ?? { code: 'INTERNAL', message: 'Plaudit returned an empty response.' });
  }
  return result.data;
}

const scoped = (projectId?: string) => (projectId ? { projectId } : {});

export const api = {
  overview: (projectId?: string) => call<OverviewResponse>('getOverview', scoped(projectId)),
  progress: (projectId?: string) => call<ImportProgress | null>('getImportProgress', scoped(projectId)),
  projects: (query: string) => call<ProjectSummary[]>('listProjects', { query }),
  startImport: (input: StartImportInput) => call<ImportProgress>('beginImport', { ...input }),
  cancelImport: (projectId?: string) => call<{ requested: boolean }>('cancelImport', scoped(projectId)),
  recentTransitions: (projectId?: string) => call<RecentTransition[]>('getRecentTransitions', { ...scoped(projectId), limit: 25 }),
  group: (projectId: string, groupId: string) => call<GroupDetail>('getGroup', { projectId, groupId }),
  lifecycles: (projectId: string, groupId: string | null, offset: number) =>
    call<LifecyclePage>('getLifecycles', { projectId, offset, ...(groupId ? { groupId } : {}) }),
  deleteData: (projectId?: string) => call<{ deletedKeys: number }>('deleteProjectData', scoped(projectId)),
};
