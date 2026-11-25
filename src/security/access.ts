import type { ProjectPermissions } from '../../shared/schemas/api';
import { JiraApiError, type JiraClient } from '../integrations/jira/client';
import { AppError } from '../services/errors';

const VIEW = 'BROWSE_PROJECTS';
const ADMINISTER = ['ADMINISTER_PROJECTS', 'ADMINISTER'] as const;

/** Asks Jira, as the invoking user. Nothing from the browser is trusted. */
export async function getProjectPermissions(userClient: JiraClient, projectId: string): Promise<ProjectPermissions> {
  try {
    const granted = await userClient.myPermissions(projectId, [VIEW, ...ADMINISTER]);
    return {
      canView: granted.has(VIEW),
      canAdminister: granted.has(VIEW) && ADMINISTER.some((key) => granted.has(key)),
    };
  } catch (error) {
    // Jira answers 404 for a project the user cannot see. Other failures must not read as "denied".
    if (error instanceof JiraApiError && [400, 403, 404].includes(error.status)) {
      return { canView: false, canAdminister: false };
    }
    throw error;
  }
}

export async function requireView(userClient: JiraClient, projectId: string): Promise<ProjectPermissions> {
  const permissions = await getProjectPermissions(userClient, projectId);
  if (!permissions.canView) {
    throw new AppError('PROJECT_ACCESS_DENIED', 'You do not have access to this project, or it does not exist.');
  }
  return permissions;
}

export async function requireAdmin(userClient: JiraClient, projectId: string): Promise<ProjectPermissions> {
  const permissions = await requireView(userClient, projectId);
  if (!permissions.canAdminister) {
    throw new AppError('PROJECT_ADMIN_REQUIRED', 'Only project administrators can import or delete workflow data.');
  }
  return permissions;
}
