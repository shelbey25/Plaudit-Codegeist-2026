import type { ApiResult } from '../../shared/schemas/api';
import { toApiError } from '../services/errors';
import { handlers, type HandlerDeps, type HandlerName, type RequestContext } from './handlers';

/**
 * Errors Forge itself must see. A needs-authentication error, left uncaught, is
 * what makes Jira show the consent screen for `asUser` calls.
 */
export function isPlatformError(error: unknown): boolean {
  return error instanceof Error && error.name === 'NEEDS_AUTHENTICATION_ERR';
}

export async function dispatch(
  name: HandlerName,
  deps: HandlerDeps,
  payload: unknown,
  ctx: RequestContext,
): Promise<ApiResult<unknown>> {
  try {
    return { ok: true, data: await handlers[name](deps, payload, ctx) };
  } catch (error) {
    if (isPlatformError(error)) throw error;
    const apiError = toApiError(error);
    if (apiError.code === 'INTERNAL') {
      console.error(JSON.stringify({ msg: 'resolver failed', name, error: error instanceof Error ? `${error.name}: ${error.message}` : 'unknown' }));
    }
    return { ok: false, error: apiError };
  }
}
