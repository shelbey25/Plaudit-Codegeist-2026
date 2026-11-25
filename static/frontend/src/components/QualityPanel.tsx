import Lozenge from '@atlaskit/lozenge';
import type { ObservationSnapshot, QualitySeverity } from '../../../../shared/schemas/api';
import { formatCount, formatPercent } from '../utils/format';
import { Card } from './Card';

const LABEL: Record<QualitySeverity, string> = { critical: 'Critical', warning: 'Warning', info: 'Note' };
const APPEARANCE = { critical: 'removed', warning: 'moved', info: 'default' } as const;

export function QualityPanel({ quality }: { quality: ObservationSnapshot['quality'] }) {
  return (
    <Card title="Data quality" subtitle="What limits the conclusions you can draw from this history. Thresholds are heuristics, not statistical tests.">
      {quality.warnings.length === 0 ? (
        <p className="muted">No problems were detected.</p>
      ) : (
        <ul className="warnings">
          {quality.warnings.map((warning) => (
            <li key={warning.code}>
              <span className="warning-tag"><Lozenge appearance={APPEARANCE[warning.severity]}>{LABEL[warning.severity]}</Lozenge></span>
              <span>
                {warning.message}
                {warning.affected !== null && (
                  <span className="muted"> {formatCount(warning.affected)}{warning.total !== null && ` of ${formatCount(warning.total)}`}.</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3 className="section-title">Missing data</h3>
      <ul className="missing">
        {quality.missing.map((field) => (
          <li key={field.field}>
            <span>{field.field}</span>
            <span className="muted">
              {field.total === 0 ? 'Not applicable' : field.missing === 0 ? 'Complete' : `Missing on ${formatCount(field.missing)} of ${formatCount(field.total)} (${formatPercent(field.missing / field.total)})`}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
