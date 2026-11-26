import Button from '@atlaskit/button/new';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage from '@atlaskit/section-message';
import type { ImportProgress } from '../../../../shared/schemas/api';
import { formatCount, formatDateTime } from '../utils/format';

export function ImportStatus({ job, canCancel, onCancel }: { job: ImportProgress; canCancel: boolean; onCancel: () => void }) {
  if (job.stalled) {
    return (
      <SectionMessage appearance="warning" title="The import stopped making progress">
        <p>The last update was {formatDateTime(job.heartbeatAt)}. You can start the import again. Issues already imported will not be duplicated.</p>
      </SectionMessage>
    );
  }
  if (job.status === 'failed') {
    return (
      <SectionMessage appearance="error" title="The import failed">
        <p>{job.error?.message ?? 'No reason was recorded.'} Any earlier results are unchanged.</p>
      </SectionMessage>
    );
  }
  if (job.status === 'cancelled') {
    return (
      <SectionMessage appearance="information" title="The import was cancelled">
        <p>{formatCount(job.importedCases)} issues had been read. Any earlier results are unchanged.</p>
      </SectionMessage>
    );
  }
  if (job.status === 'completed') return null;

  const done = job.importedCases + job.skippedCases;
  const known = job.expectedCases !== null && job.expectedCases > 0;
  const share = known ? Math.min(done / job.expectedCases!, 1) : 0;
  const label =
    job.phase === 'analyzing' ? 'Measuring how work moved'
    : job.phase === 'queued' ? 'Waiting to start'
    : job.sample ? 'Loading sample history'
    : 'Reading work items and their history from Jira';
  return (
    <section className="import-progress" aria-live="polite" aria-label="Import progress">
      <div className="import-progress-head">
        <div>
          <strong>{label}</strong>
          <div className="muted">
            {formatCount(done)}{known && ` of about ${formatCount(job.expectedCases!)}`} issues, {formatCount(job.importedEvents)} events
            {job.waitingUntil && `. Jira is limiting requests, resuming around ${formatDateTime(job.waitingUntil)}`}
          </div>
        </div>
        {canCancel && <Button spacing="compact" onClick={onCancel}>Cancel import</Button>}
      </div>
      <ProgressBar ariaLabel="Import progress" value={share} isIndeterminate={!known || job.phase === 'analyzing'} />
    </section>
  );
}
