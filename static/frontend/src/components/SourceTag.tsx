import type { ValueSource } from '../../../../shared/schemas/simulation';

/** Every input and result says whether it was measured or assumed. */
export function SourceTag({ source }: { source: ValueSource }) {
  return <span className={`source-tag source-${source}`}>{source === 'measured' ? 'Measured' : 'Assumed'}</span>;
}
