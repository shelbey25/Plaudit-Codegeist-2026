import { describe, expect, it } from 'vitest';
import { formatCount, formatDuration, formatPercent, formatWeek } from './format';

describe('format', () => {
  it.each([[0, '0 s'], [59, '59 s'], [60, '1 min'], [3599, '60 min'], [3600, '1 h'], [5400, '1.5 h'], [172_799, '48 h'], [172_800, '2 d'], [216_000, '2.5 d']])('formats %i seconds', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });
  it('does not round a small or near-total share to 0% or 100%', () => {
    expect([0, 0.001, 0.5, 0.999, 1].map(formatPercent)).toEqual(['0%', '<1%', '50%', '>99%', '100%']);
  });
  it('groups thousands', () => {
    expect(formatCount(12345)).toBe('12,345');
  });
  it('labels weeks in UTC whatever the local time zone', () => {
    expect(formatWeek('2026-11-23T00:00:00.000Z')).toBe('Nov 23');
  });
});
