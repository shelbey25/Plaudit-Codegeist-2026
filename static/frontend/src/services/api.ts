import { invoke } from '@forge/bridge';
import type { OrganizationContextResponse } from '../../../../shared/schemas/api';
import type {
  ApiError,
  ApiResult,
  GroupDetail,
  ImportProgress,
  LifecyclePage,
  LifecycleGroups,
  GroupKind,
  WeeklyBreakdown,
  WorkStructure,
  OverviewResponse,
  ProjectSummary,
  RecentTransition,
  StartImportInput,
} from '../../../../shared/schemas/api';
import type { SimulationConfig, SimulationRunView, SimulationSetup, SimulationSummary, TechnologyDraft } from '../../../../shared/schemas/simulation';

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
  /** Invented history, for trying Plaudit where a project has none. Replaced by the next import. */
  loadSampleHistory: (projectId: string) => call<ImportProgress>('loadSampleHistory', { projectId }),
  cancelImport: (projectId?: string) => call<{ requested: boolean }>('cancelImport', scoped(projectId)),
  recentTransitions: (projectId?: string) => call<RecentTransition[]>('getRecentTransitions', { ...scoped(projectId), limit: 25 }),
  group: (projectId: string, groupId: string) => call<GroupDetail>('getGroup', { projectId, groupId }),
  /** Routes and detours for all tasks or one group, reading no task. */
  routes: (projectId: string, groupId: string | null) =>
    call<LifecyclePage>('getLifecycles', { projectId, offset: 0, limit: 0, ...(groupId ? { groupId } : {}) }).then((page) => page.paths),
  lifecycleGroups: (projectId: string, kind: GroupKind) => call<LifecycleGroups>('getLifecycleGroups', { projectId, kind }),
  weeklyBreakdown: (projectId: string, kind: GroupKind) => call<WeeklyBreakdown>('getWeeklyBreakdown', { projectId, kind }),
  workStructure: (projectId: string) => call<WorkStructure>('getWorkStructure', { projectId }),
  simulationSetup: (projectId: string) => call<SimulationSetup>('getSimulationSetup', { projectId }),
  simulations: (projectId: string) => call<SimulationSummary[]>('listSimulations', { projectId }),
  simulation: (projectId: string, runId: string) => call<SimulationRunView>('getSimulation', { projectId, runId }),
  /** origin keeps AI estimates labelled when the inputs came from a draft or an earlier run. */
  startSimulation: (projectId: string, name: string, config: SimulationConfig, origin: { draftId?: string; fromRunId?: string } = {}) =>
    call<SimulationRunView>('startSimulation', { projectId, name, config, ...origin }),
  organization: (projectId: string) => call<OrganizationContextResponse>('getOrganizationContext', { projectId }),
  drafts: (projectId: string) => call<TechnologyDraft[]>('listDrafts', { projectId }),
  /** Fills a draft from a description with Forge LLMs. The draft is saved. */
  describe: (projectId: string, description: string, useConfluence: boolean) =>
    call<{ draft: TechnologyDraft; notes: string[]; pagesUsed: string[] }>('describeTechnology', { projectId, description, useConfluence }),
  deleteDraft: (projectId: string, draftId: string) => call<{ deleted: boolean }>('deleteDraft', { projectId, draftId }),
  cancelSimulation: (projectId: string, runId: string) => call<{ cancelled: boolean }>('cancelSimulation', { projectId, runId }),
  deleteSimulation: (projectId: string, runId: string) => call<{ deleted: boolean }>('deleteSimulation', { projectId, runId }),
  deleteData: (projectId?: string) => call<{ deletedKeys: number }>('deleteProjectData', scoped(projectId)),
};
