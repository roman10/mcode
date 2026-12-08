import { describe, expect, it } from 'vitest';
import {
  decodeKeyEscapes,
  devtoolsInputRefusal,
  type DevtoolsInput,
} from '../../../src/devtools/input-guard';
import { makeSession } from '../test-factories';

const keys = (data: string): DevtoolsInput => ({ kind: 'keys', data });
const PLAN_APPROVAL: DevtoolsInput = { kind: 'plan-approval' };

describe('decodeKeyEscapes', () => {
  it('decodes the escapes terminal_send_keys documents', () => {
    expect(decodeKeyEscapes('ls\\r')).toBe('ls\r');
    expect(decodeKeyEscapes('\\x03')).toBe('\x03');
    expect(decodeKeyEscapes('a\\tb\\nc\\u0031')).toBe('a\tb\nc1');
  });
});

describe('devtoolsInputRefusal', () => {
  const real = (overrides = {}) => makeSession({ isTest: false, sessionType: 'claude', ...overrides });

  it('never restricts test sessions', () => {
    const waiting = makeSession({ isTest: true, status: 'waiting' });
    expect(devtoolsInputRefusal({ session: waiting, hasPendingPermission: true, input: keys('1\r') })).toBeNull();
    expect(devtoolsInputRefusal({ session: waiting, hasPendingPermission: true, input: PLAN_APPROVAL })).toBeNull();
  });

  it('lets a real session receive input while it is not at a prompt', () => {
    for (const status of ['starting', 'active', 'idle', 'detached', 'ended'] as const) {
      expect(devtoolsInputRefusal({ session: real({ status }), hasPendingPermission: false, input: keys('1\r') }))
        .toBeNull();
    }
  });

  it('refuses all input to a waiting real session, except rejecting keys', () => {
    const session = real({ status: 'waiting' });
    for (const data of ['1', '1\r', '\r', 'y', '\x1b[B\r', 'hello\r', '\x1b1', '\x1b[A', '\x03y', '\x1b\r']) {
      expect(devtoolsInputRefusal({ session, hasPendingPermission: false, input: keys(data) }), JSON.stringify(data))
        .toMatch(/needs a human decision/);
    }
  });

  it('refuses when a permission request is held even if status is stale', () => {
    expect(devtoolsInputRefusal({ session: real({ status: 'active' }), hasPendingPermission: true, input: keys('1') }))
      .toMatch(/permission request/);
  });

  it('allows Esc and Ctrl-C alone while guarded (they can only reject / interrupt)', () => {
    const session = real({ status: 'waiting' });
    for (const data of ['\x1b', '\x03', '\x03\x03', '\x1b\x1b']) {
      expect(devtoolsInputRefusal({ session, hasPendingPermission: true, input: keys(data) }), JSON.stringify(data))
        .toBeNull();
    }
  });

  it('refuses empty input while guarded (nothing to prove it is harmless)', () => {
    expect(devtoolsInputRefusal({ session: real({ status: 'waiting' }), hasPendingPermission: false, input: keys('') }))
      .not.toBeNull();
  });

  it('refuses a queued plan approval on a real session regardless of status', () => {
    for (const status of ['active', 'idle', 'waiting'] as const) {
      expect(devtoolsInputRefusal({ session: real({ status }), hasPendingPermission: false, input: PLAN_APPROVAL }))
        .toMatch(/plan menu/);
    }
  });

  it('says what to do instead', () => {
    const msg = devtoolsInputRefusal({
      session: real({ status: 'waiting', sessionId: 'abc' }), hasPendingPermission: false, input: keys('1'),
    });
    expect(msg).toContain('abc');
    expect(msg).toMatch(/answer .* in mcode or the terminal/i);
  });

  it('returns null for an unknown session (the tool reports not-found itself)', () => {
    expect(devtoolsInputRefusal({ session: null, hasPendingPermission: false, input: keys('1') })).toBeNull();
  });
});
