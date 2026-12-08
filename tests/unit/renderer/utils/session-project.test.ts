import { describe, expect, it } from 'vitest';
import { getSessionLocationLabel } from '../../../../src/renderer/utils/session-project';
import { makeSession } from '../../test-factories';

describe('getSessionLocationLabel', () => {
  it('shows the project name rather than the absolute cwd', () => {
    const session = makeSession({ cwd: '/Users/me/code/mcode/src/main', projectPath: '/Users/me/code/mcode' });
    expect(getSessionLocationLabel(session)).toBe('mcode');
  });

  it('prefers a manual project override', () => {
    const session = makeSession({
      cwd: '/Users/me/code/mcode', projectPath: '/Users/me/code/mcode', projectOverride: '/Users/me/code/geo',
    });
    expect(getSessionLocationLabel(session)).toBe('geo');
  });

  it('falls back to the cwd folder name when there is no project', () => {
    expect(getSessionLocationLabel(makeSession({ cwd: '/Users/me/scratch/' }))).toBe('scratch');
    expect(getSessionLocationLabel(makeSession({ cwd: '/Users/me/scratch', projectPath: '' }))).toBe('scratch');
  });

  it('keeps the root path visible instead of returning an empty label', () => {
    expect(getSessionLocationLabel(makeSession({ cwd: '/' }))).toBe('/');
  });
});
