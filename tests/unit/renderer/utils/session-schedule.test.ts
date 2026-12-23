import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { USER_CHOICE_MENU_REASON } from '../../../../src/shared/constants';
import {
  canScheduleSession,
  formatScheduleTime,
  getSchedulePresets,
  localInputToIso,
  toLocalInput,
} from '../../../../src/renderer/utils/session-schedule';
import { makeSession } from '../../test-factories';

describe('formatScheduleTime', () => {
  // Wed 23 Dec 2026, 16:20 local time in any test-runner timezone.
  const now = new Date(2026, 11, 23, 16, 20).getTime();
  const format = (...parts: [number, number, number, number, number, number?]) =>
    formatScheduleTime(new Date(...parts).toISOString(), now);

  it.each([
    [[2026, 11, 23, 18, 0], 'Today 18:00 · in 1h 40m'],
    [[2026, 11, 23, 16, 25], 'Today 16:25 · in 5m'],
    [[2026, 11, 23, 18, 20], 'Today 18:20 · in 2h'],
    [[2026, 11, 24, 9, 0], 'Tomorrow 09:00 · in 16h 40m'],
    [[2026, 11, 28, 8, 30], 'Mon 28 Dec 08:30 · in 4d 16h'],
    [[2026, 11, 25, 16, 20], 'Fri 25 Dec 16:20 · in 2d'],
    [[2027, 0, 4, 9, 0], 'Mon 4 Jan 2027 09:00 · in 11d 16h'],
  ] as const)('formats %j as %s', (parts, expected) => {
    expect(format(...(parts as unknown as [number, number, number, number, number]))).toBe(expected);
  });

  it('counts a started minute as a whole one, so it never reads "in 0m"', () => {
    expect(format(2026, 11, 23, 16, 20, 5)).toBe('Today 16:20 · in 1m');
    expect(formatScheduleTime(new Date(2026, 11, 23, 17, 20).toISOString(), now + 1000)).toBe('Today 17:20 · in 1h');
  });

  it('says "due now" at and after the time', () => {
    expect(format(2026, 11, 23, 16, 20)).toBe('Today 16:20 · due now');
    expect(format(2026, 11, 23, 16, 19)).toBe('Today 16:19 · due now');
    expect(format(2026, 11, 22, 18, 0)).toBe('Tue 22 Dec 18:00 · due now');
  });

  it('returns nothing for an unreadable time', () => {
    expect(formatScheduleTime('nonsense', now)).toBe('');
  });
});

describe('getSchedulePresets', () => {
  const presets = (now: Date) => Object.fromEntries(getSchedulePresets(now).map(({ label, at }) => [label, toLocalInput(at)]));

  it('offers one hour, tonight, tomorrow and next Monday', () => {
    expect(presets(new Date(2026, 11, 23, 16, 20, 40))).toEqual({
      'In 1 hour': '2026-12-23T17:20',
      'Today 18:00': '2026-12-23T18:00',
      'Tomorrow 09:00': '2026-12-24T09:00',
      'Next Monday 09:00': '2026-12-28T09:00',
    });
  });

  it('drops Today 18:00 once it has come', () => {
    expect(presets(new Date(2026, 11, 23, 17, 59, 59))['Today 18:00']).toBeDefined();
    expect(presets(new Date(2026, 11, 23, 18, 0))['Today 18:00']).toBeUndefined();
  });

  it('means the Monday after today, across a year end', () => {
    expect(presets(new Date(2026, 11, 28, 7, 0))['Next Monday 09:00']).toBe('2027-01-04T09:00');
    expect(presets(new Date(2026, 11, 27, 7, 0))['Next Monday 09:00']).toBe('2026-12-28T09:00');
  });
});

describe('local time to UTC', () => {
  let tz: string | undefined;
  beforeEach(() => { tz = process.env.TZ; process.env.TZ = 'America/Los_Angeles'; });
  afterEach(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });

  it('uses the offset in force on the chosen day, not today’s', () => {
    expect(localInputToIso('2026-12-24T09:00')).toBe('2026-12-24T17:00:00.000Z'); // PST
    expect(localInputToIso('2026-07-01T09:00')).toBe('2026-07-01T16:00:00.000Z'); // PDT
  });

  it('keeps presets at the same clock time across a DST change', () => {
    // Sat 7 Mar 2026; clocks go forward on Sunday the 8th.
    const at = Object.fromEntries(getSchedulePresets(new Date('2026-03-07T20:00:00Z')).map((p) => [p.id, p.at.toISOString()]));
    expect(at.tomorrow).toBe('2026-03-08T16:00:00.000Z');
    expect(at['next-monday']).toBe('2026-03-09T16:00:00.000Z');
    // Sat 31 Oct 2026; clocks go back on Sunday 1 November.
    const back = getSchedulePresets(new Date('2026-10-31T19:00:00Z')).find((p) => p.id === 'tomorrow')!;
    expect(back.at.toISOString()).toBe('2026-11-01T17:00:00.000Z');
  });

  it('counts real hours to a time beyond the change', () => {
    expect(formatScheduleTime('2026-03-08T16:00:00Z', Date.parse('2026-03-07T17:00:00Z')))
      .toBe('Tomorrow 09:00 · in 23h');
  });

  it('moves a time the clock skips forward', () => {
    expect(localInputToIso('2026-03-08T02:30')).toBe('2026-03-08T10:30:00.000Z'); // 03:30 PDT
  });

  it('round-trips through the date input', () => {
    expect(toLocalInput(new Date('2026-12-24T17:00:00Z'))).toBe('2026-12-24T09:00');
    expect(localInputToIso(toLocalInput(new Date('2026-07-01T16:05:00Z')))).toBe('2026-07-01T16:05:00.000Z');
  });

  it.each(['', 'nonsense'])('rejects %j', (value) => {
    expect(localInputToIso(value)).toBeNull();
  });
});

describe('canScheduleSession', () => {
  it.each(['idle', 'active', 'starting', 'detached', 'ended'] as const)('allows a %s session', (status) => {
    expect(canScheduleSession(makeSession({ status }), false)).toBe(true);
  });

  it('refuses a session at a permission or choice prompt', () => {
    expect(canScheduleSession(makeSession({ status: 'waiting' }), false)).toBe(false);
    expect(canScheduleSession(makeSession({ status: 'active' }), true)).toBe(false);
    expect(canScheduleSession(
      makeSession({ status: 'idle', attentionLevel: 'action', attentionReason: USER_CHOICE_MENU_REASON }), false,
    )).toBe(false);
  });

  it('allows a session that merely finished its turn', () => {
    expect(canScheduleSession(
      makeSession({ status: 'idle', attentionLevel: 'action', attentionReason: 'Finished — awaiting input' }), false,
    )).toBe(true);
  });
});
