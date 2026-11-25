export { formatCount, formatDuration, formatPercent } from '../../../../shared/format';

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** Full below 10,000, then compact, so axis labels stay short. */
export const formatAxis = (value: number): string => (value < 10_000 ? value.toLocaleString('en-US') : compact.format(value));

export const formatDate = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Weeks are defined in UTC, so their labels must be too. */
export const formatWeek = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
