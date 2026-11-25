import type { TimeWindow } from '../../../shared/schemas/api';

/**
 * Selects every case needed to observe a time window.
 *
 * An issue with any change inside the window has `updated >= from`. An issue
 * with no change inside the window matters only if it is still open, because it
 * is part of the backlog. Selecting on `created` alone would drop older cases
 * that were worked on during the window and bias durations downward.
 *
 * Bounds are unquoted epoch milliseconds. Quoted JQL dates are interpreted in
 * the caller's time zone, which differs between the user and the app.
 */
export function buildWindowJql(projectId: string, window: TimeWindow): string {
  if (!/^\d+$/.test(projectId)) throw new Error('projectId must be numeric');
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  if (Number.isNaN(from) || Number.isNaN(to) || from >= to) {
    throw new Error('window must be a valid, non-empty range');
  }
  return `project = ${projectId} AND created <= ${to} AND (updated >= ${from} OR statusCategory != Done)`;
}

/** Creation order is stable while issues are being edited during an import. */
export const IMPORT_ORDER = ' ORDER BY created ASC, key ASC';
