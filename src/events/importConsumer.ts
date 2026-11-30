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
  const started = deps.now();
  try {
    const { outcome, steps } = await runImportStep(deps, message, installationId);
    // How long the message waited in the queue, and how long its steps took: the two parts of an import's time.
    console.log(JSON.stringify({ msg: 'import step', jobId: message.jobId, step: message.step.step, kind: message.step.kind, outcome, steps, waitedMs: waited(message, started), ranMs: deps.now() - started }));
    return { action: 'done' };
  } catch (error) {
    // A step after the first may have failed: the pages before it are saved, and this message, retried, re-sends it.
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

/** Set by the queue adapter when it sends a message. Absent in tests. */
function waited(message: ImportMessage, now: number): number | null {
  return typeof message.sentAt === 'number' ? Math.max(0, now - message.sentAt) : null;
}

/** Error class and message only. Response bodies can contain customer content. */
function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
}
