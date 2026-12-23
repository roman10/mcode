import { describe, expect, it } from 'vitest';
import { parseZonedTime } from '../../../src/shared/zoned-time';

describe('parseZonedTime', () => {
  it.each([
    ['2026-12-24T09:00:00-08:00', '2026-12-24T17:00:00.000Z'],
    ['2026-12-24T09:00:00+0800', '2026-12-24T01:00:00.000Z'],
    ['2026-12-24T09:00+05:30', '2026-12-24T03:30:00.000Z'],
    ['2026-12-24T09:00:00Z', '2026-12-24T09:00:00.000Z'],
    ['2026-12-24T09:00:00.250Z', '2026-12-24T09:00:00.250Z'],
    ['2028-02-29T00:00:00Z', '2028-02-29T00:00:00.000Z'],
  ])('converts %s to UTC', (input, expected) => {
    expect(parseZonedTime(input)).toBe(expected);
  });

  it.each(['2026-12-24T09:00:00', '2026-12-24'])('refuses %s, which has no offset', (input) => {
    expect(() => parseZonedTime(input)).toThrow(/offset/i);
  });

  it.each(['', 'tomorrow', '2026-02-30T09:00:00Z', '2026-12-24T25:00:00Z', '2026-12-24T09:00:00+99:00'])(
    'refuses %j',
    (input) => {
      expect(() => parseZonedTime(input)).toThrow(/invalid time/i);
    },
  );
});
