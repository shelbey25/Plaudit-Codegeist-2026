import { JiraApiError, JiraRateLimitError } from '../integrations/jira/client';
import { AppError } from '../services/errors';
import type { ImportMessage } from '../services/importJob';
import { failImport, MAX_RETRIES, noteWaiting, runImportStep, type ImportDeps } from '../services/importService';

/** What the queue adapter should do next. */
export type ConsumerDecision =
  | { action: 'done' }
  | { action: 'retry'; afterSeconds: number; reason: 'rate_limited' | 'transient' };

/** Forge caps retry delays at 15 minutes. */
const MAX_RETRY_SECONDS = 900;

export async function consumeImportMessage(
  deps: ImportDeps,
  message: ImportMessage,
  installationId: string,
  retryCount: number,
): Promise<ConsumerDecision> {
  try {
    const outcome = await runImportStep(deps, message, installationId);
    console.log(JSON.stringify({ msg: 'import step', jobId: message.jobId, step: message.step.step, kind: message.step.kind, outcome }));
    return { action: 'done' };
  } catch (error) {
    console.error(JSON.stringify({ msg: 'import step failed', jobId: message.jobId, step: message.step.step, retryCount, error: describe(error) }));

    if (error instanceof JiraRateLimitError) {
      const afterSeconds = Math.min(Math.max(error.retryAfterSeconds, 1), MAX_RETRY_SECONDS);
      await noteWaiting(deps, message, afterSeconds);
      return { action: 'retry', afterSeconds, reason: 'rate_limited' };
    }
    const permanent = error instanceof AppError || (error instanceof JiraApiError && !error.retryable);
    if (permanent || retryCount >= MAX_RETRIES) {
      await failImport(deps, message, error);
      return { action: 'done' };
    }
    return { action: 'retry', afterSeconds: Math.min(5 * 2 ** retryCount, MAX_RETRY_SECONDS), reason: 'transient' };
  }
}

/** Error class and message only. Response bodies can contain customer content. */
function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
}
