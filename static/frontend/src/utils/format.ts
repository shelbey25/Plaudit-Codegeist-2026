import { formatDuration } from '../../../../shared/format';

export { formatCount, formatDuration, formatPercent } from '../../../../shared/format';

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** Full below 10,000, then compact, so axis labels stay short. */
export const formatAxis = (value: number): string => (value < 10_000 ? value.toLocaleString('en-US') : compact.format(value));

/** Cents only where they matter, such as a price per case. Never shows -$0. */
export function formatMoney(value: number): string {
  if (!Number.isFinite(value)) return 'Unknown';
  const abs = Math.abs(value);
  const text = abs < 100 && !Number.isInteger(abs) ? abs.toFixed(2) : Math.round(abs).toLocaleString('en-US');
  return `${value < 0 && Number(text.replace(/,/g, '')) !== 0 ? '-' : ''}$${text}`;
}

export const formatHours = (hours: number): string => (Number.isFinite(hours) ? formatDuration(hours * 3600) : 'Unknown');

export const formatDate = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Weeks are defined in UTC, so their labels must be too. */
export const formatWeek = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
