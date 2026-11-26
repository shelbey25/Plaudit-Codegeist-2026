import type { ValueSource } from '../../../../shared/schemas/simulation';

const LABEL: Record<ValueSource, string> = { measured: 'Measured', assumed: 'Assumed', ai_estimate: 'AI estimate', atlassian: 'From Atlassian' };

/** Every input and result says whether it was measured, assumed, or estimated by the AI agent. */
export function SourceTag({ source }: { source: ValueSource }) {
  return <span className={`source-tag source-${source}`}>{LABEL[source]}</span>;
}
