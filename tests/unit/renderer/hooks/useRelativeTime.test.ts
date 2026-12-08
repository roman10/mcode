import { describe, expect, it } from 'vitest';
import {
  formatAbsoluteTime,
  formatCompactTimeAt,
  formatShortTimeAt,
} from '../../../../src/renderer/hooks/useRelativeTime';

// Local-time constructor so the expectations hold in any test-runner timezone.
const now = new Date(2026, 11, 8, 15, 30, 0).getTime();
const ago = (ms: number): string => new Date(now - ms).toISOString();
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('formatCompactTimeAt', () => {
  it.each([
    [0, 'now'],
    [59 * SEC, 'now'],
    [MIN, '1m'],
    [5 * MIN, '5m'],
    [59 * MIN + 59 * SEC, '59m'],
    [HOUR, '1h'],
    [3 * HOUR, '3h'],
    [23 * HOUR + 59 * MIN, '23h'],
    [DAY, '1d'],
    [2 * DAY, '2d'],
    [6 * DAY + 23 * HOUR, '6d'],
  ])('formats %ims ago as %s', (ms, expected) => {
    expect(formatCompactTimeAt(ago(ms), now)).toBe(expected);
  });

  it('falls back to a short month/day date after a week', () => {
    expect(formatCompactTimeAt(new Date(2026, 10, 3, 9, 0).toISOString(), now)).toBe('Nov 3');
  });

  it('adds the year for dates in another year', () => {
    expect(formatCompactTimeAt(new Date(2025, 2, 14, 9, 0).toISOString(), now)).toBe('Mar 14, 2025');
  });

  it('treats small clock skew in the future as now', () => {
    expect(formatCompactTimeAt(new Date(now + 5 * SEC).toISOString(), now)).toBe('now');
  });

  it('returns an empty string for missing or invalid timestamps', () => {
    expect(formatCompactTimeAt('', now)).toBe('');
    expect(formatCompactTimeAt('not a date', now)).toBe('');
  });
});

describe('formatAbsoluteTime', () => {
  it('returns the full local timestamp for hover text', () => {
    const iso = new Date(2026, 11, 8, 14, 12).toISOString();
    expect(formatAbsoluteTime(iso)).toBe(new Date(iso).toLocaleString());
  });

  it('returns an empty string for invalid input', () => {
    expect(formatAbsoluteTime('')).toBe('');
    expect(formatAbsoluteTime('nope')).toBe('');
  });
});

describe('formatShortTimeAt (tile header format, unchanged)', () => {
  it('keeps its seconds/minutes/clock/day output', () => {
    expect(formatShortTimeAt(ago(30 * SEC), now)).toBe('30s ago');
    expect(formatShortTimeAt(ago(5 * MIN), now)).toBe('5m ago');
    expect(formatShortTimeAt(new Date(2026, 11, 8, 14, 12).toISOString(), now)).toBe('14:12');
    expect(formatShortTimeAt(new Date(2026, 11, 7, 10, 32).toISOString(), now)).toBe('Mon 10:32');
  });
});
