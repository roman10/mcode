import { describe, expect, it } from 'vitest';
import {
  devtoolsPendingPermissions,
  permissionRespondRefusal,
} from '../../../src/devtools/tools/permission-tools';
import type { PendingPermission } from '../../../src/shared/types';
import { makeSession } from '../test-factories';

function pending(sessionId: string): PendingPermission {
  return {
    requestId: `req-${sessionId}`, sessionId, toolName: 'Bash', summary: 'Run deploy --token ***',
    toolInput: { command: 'deploy --token hunter2' }, tooLarge: false, inputBytes: 40, toolUseId: 'toolu_1',
    cwd: '/repo', createdAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('devtoolsPendingPermissions', () => {
  const sessions = {
    real: makeSession({ sessionId: 'real', isTest: false }),
    test: makeSession({ sessionId: 'test', isTest: true }),
  } as const;
  const getSession = (id: string) => sessions[id as keyof typeof sessions] ?? null;

  it('includes the full input only for test sessions', () => {
    const [real, test] = devtoolsPendingPermissions([pending('real'), pending('test')], getSession);
    expect(real).not.toHaveProperty('toolInput');
    expect(JSON.stringify(real)).not.toContain('hunter2');
    expect(real).toMatchObject({ requestId: 'req-real', toolName: 'Bash', summary: 'Run deploy --token ***', isTestSession: false });
    expect(test).toMatchObject({ toolInput: { command: 'deploy --token hunter2' }, isTestSession: true });
  });

  it('treats unknown sessions as not test sessions', () => {
    const [gone] = devtoolsPendingPermissions([pending('gone')], getSession);
    expect(gone).not.toHaveProperty('toolInput');
  });

  it('filters by session', () => {
    expect(devtoolsPendingPermissions([pending('real'), pending('test')], getSession, 'test').map((p) => p.sessionId))
      .toEqual(['test']);
  });
});

describe('permissionRespondRefusal', () => {
  it('allows only existing test sessions', () => {
    expect(permissionRespondRefusal(makeSession({ isTest: true }), 's')).toBeNull();
    expect(permissionRespondRefusal(makeSession({ isTest: false }), 's')).toMatch(/not a test session/);
    expect(permissionRespondRefusal(null, 's')).toMatch(/not found/);
  });
});
