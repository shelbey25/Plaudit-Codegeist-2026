import type { MissingField, QualityWarning } from '../../shared/schemas/api';
import type { CaseBundle, CaseQualityFlag } from '../../shared/schemas/workflow';
import type { ImportJob } from './importJob';

/** Heuristic thresholds. Documented in docs/assumptions.md. Not statistical guarantees. */
export const QUALITY_THRESHOLDS = {
  minCompletedCases: 30,
  visibilityGapWarning: 0.02,
  visibilityGapCritical: 0.1,
  lateStartShare: 0.2,
  censoredShare: 0.4,
  instantVisitSeconds: 60,
  instantVisitShare: 0.25,
} as const;

export interface QualityInput {
  bundles: readonly CaseBundle[];
  job: Pick<ImportJob, 'expectedCases' | 'importedCases' | 'skippedCases' | 'droppedChanges' | 'truncated'>;
  windowFrom: number;
  windowTo: number;
  earliestEvent: number | null;
  observedCases: number;
  completedCases: number;
  openAtWindowEnd: number;
  casesWithoutTransitions: number;
  reliableVisitSeconds: readonly number[];
  unreliableVisits: number;
}

export function assessQuality(input: QualityInput): { warnings: QualityWarning[]; missing: MissingField[] } {
  const { bundles, job } = input;
  const t = QUALITY_THRESHOLDS;
  const warnings: QualityWarning[] = [];
  const add = (
    code: string,
    severity: QualityWarning['severity'],
    message: string,
    affected: number | null = null,
    total: number | null = null,
  ) => warnings.push({ code, severity, message, affected, total });

  const total = bundles.length;
  if (total === 0) {
    add('NO_CASES', 'critical', 'No issues matched this window, so there is nothing to observe.');
  }

  const retrieved = job.importedCases + job.skippedCases;
  if (job.expectedCases !== null && job.expectedCases > 0 && !job.truncated) {
    const gap = (job.expectedCases - retrieved) / job.expectedCases;
    if (gap > t.visibilityGapWarning) {
      add(
        'APP_VISIBILITY_GAP',
        gap > t.visibilityGapCritical ? 'critical' : 'warning',
        'Plaudit imported fewer issues than you can see. Issue security or project roles may hide some from the app.',
        job.expectedCases - retrieved,
        job.expectedCases,
      );
    }
  }
  if (job.truncated) {
    add('TRUNCATED', 'critical', 'The import reached its size limit, so the newest issues in the window are missing. Use a shorter window.', retrieved, job.expectedCases);
  }
  if (job.skippedCases > 0) {
    add('SKIPPED_CASES', 'warning', 'Some issues were skipped because Jira did not return a creation time or status.', job.skippedCases, retrieved);
  }
  if (job.droppedChanges > 0) {
    add('DROPPED_CHANGES', 'warning', 'Some changelog entries were ignored because they had no usable time or destination.', job.droppedChanges);
  }

  if (total > 0) {
    if (input.completedCases < t.minCompletedCases) {
      add('SMALL_SAMPLE', 'warning', `Fewer than ${t.minCompletedCases} issues were completed in this window. Duration statistics may not be representative.`, input.completedCases, t.minCompletedCases);
    }
    const windowMs = input.windowTo - input.windowFrom;
    if (input.earliestEvent !== null && input.earliestEvent - input.windowFrom > windowMs * t.lateStartShare) {
      add('LATE_START', 'warning', 'The first recorded activity is well after the start of the window, so coverage is shorter than requested.');
    }
    if (input.openAtWindowEnd > input.observedCases * t.censoredShare) {
      add('RIGHT_CENSORED', 'warning', 'Many issues are still open. Their durations are unknown and are left out, which makes typical durations look shorter than they are.', input.openAtWindowEnd, input.observedCases);
    }
    if (input.casesWithoutTransitions > 0) {
      add('NO_TRANSITIONS', 'info', 'Some issues have no recorded status change.', input.casesWithoutTransitions, total);
    }
    flagged('discontinuous_history', 'DISCONTINUOUS_HISTORY', 'warning', 'Some status histories skip a step. The affected durations are left out.');
    flagged('current_state_mismatch', 'STATE_MISMATCH', 'warning', 'For some issues the last recorded status change does not match the current status.');
    flagged('event_before_creation', 'EVENT_BEFORE_CREATION', 'warning', 'Some changes are dated before the issue was created. The affected durations are left out.');
    flagged('moved_between_projects', 'MOVED_CASES', 'info', 'Some issues were moved from another project and carry part of its history.');
    flagged('unknown_state_category', 'UNKNOWN_CATEGORY', 'info', 'Some statuses no longer exist in the project, so whether they count as open or done is unknown.');

    const instant = input.reliableVisitSeconds.filter((seconds) => seconds < t.instantVisitSeconds).length;
    if (input.reliableVisitSeconds.length > 0 && instant / input.reliableVisitSeconds.length > t.instantVisitShare) {
      add('INSTANT_VISITS', 'warning', 'Many status visits last under a minute. This is typical of bulk edits, automation, or test data.', instant, input.reliableVisitSeconds.length);
    }
    if (input.unreliableVisits > 0) {
      add('EXCLUDED_DURATIONS', 'info', 'Some durations were left out because the recorded history contradicts itself.', input.unreliableVisits);
    }
  }

  const missing: MissingField[] = [
    countMissing('Recorded effort (time tracking)', (b) => b.case.recordedEffortSeconds === null),
    countMissing('Priority', (b) => b.case.priority === null),
    countMissing('Assignee', (b) => b.case.assigneeId === null),
    countMissingAmong('Resolution date on completed issues', (b) => b.case.currentState.category === 'done', (b) => b.case.resolvedAt === null),
  ];
  const effort = missing[0]!;
  if (total > 0 && effort.missing === effort.total) {
    add('NO_LABOR_MEASUREMENTS', 'info', 'No issue has recorded effort. Durations here are elapsed calendar time, and labor time will have to be entered as an assumption.', effort.missing, effort.total);
  }

  const rank = { critical: 0, warning: 1, info: 2 };
  warnings.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return { warnings, missing };

  function flagged(flag: CaseQualityFlag, code: string, severity: QualityWarning['severity'], message: string) {
    const affected = bundles.filter((b) => b.case.qualityFlags.includes(flag)).length;
    if (affected > 0) add(code, severity, message, affected, total);
  }
  function countMissing(field: string, isMissing: (b: CaseBundle) => boolean): MissingField {
    return countMissingAmong(field, () => true, isMissing);
  }
  function countMissingAmong(field: string, applies: (b: CaseBundle) => boolean, isMissing: (b: CaseBundle) => boolean): MissingField {
    const relevant = bundles.filter(applies);
    return { field, missing: relevant.filter(isMissing).length, total: relevant.length };
  }
}
