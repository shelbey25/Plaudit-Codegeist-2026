/**
 * Jira returns timestamps in several shapes. Issue fields use
 * "2021-01-20T15:58:12.797+1100". The bulk changelog schema says date-time, but
 * its official example returns a 10-digit number, so both are accepted.
 */
const OFFSET_WITHOUT_COLON = /([+-]\d{2})(\d{2})$/;
/** Below this, a number is epoch seconds. As milliseconds it would be before 1973-03. */
const SECONDS_CEILING = 100_000_000_000;

export function parseJiraTimestamp(value: unknown): string | null {
  if (typeof value === 'number') return fromEpoch(value);
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '') return null;
  if (/^\d+$/.test(text)) return fromEpoch(Number(text));
  const ms = Date.parse(text.replace(OFFSET_WITHOUT_COLON, '$1:$2'));
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function fromEpoch(value: number): string | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const ms = value < SECONDS_CEILING ? value * 1000 : value;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
