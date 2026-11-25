import type { ApiError, ErrorCode } from '../../shared/schemas/api';
import { JiraApiError, JiraRateLimitError, JiraResponseError } from '../integrations/jira/client';

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: ApiError['details'],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** Safe for the browser: no stack traces, no response bodies, no identifiers. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
  }
  if (error instanceof JiraRateLimitError) {
    return {
      code: 'JIRA_RATE_LIMITED',
      message: `Jira is limiting requests. Try again in about ${error.retryAfterSeconds} seconds.`,
      details: { retryAfterSeconds: error.retryAfterSeconds },
    };
  }
  if (error instanceof JiraResponseError) {
    return { code: 'JIRA_RESPONSE_INVALID', message: 'Jira returned data in an unexpected format.', details: { operation: error.op } };
  }
  if (error instanceof JiraApiError) {
    if (error.status === 401 || error.status === 403 || error.status === 404) {
      return {
        code: 'PROJECT_ACCESS_DENIED',
        message: 'Jira denied access to data this operation needs.',
        details: { operation: error.op, status: error.status },
      };
    }
    return {
      code: 'JIRA_UNAVAILABLE',
      message: 'Jira could not complete the request.',
      details: { operation: error.op, status: error.status },
    };
  }
  return { code: 'INTERNAL', message: 'Something went wrong in Plaudit. Check the app logs for details.' };
}
