import { describe, expect, it } from 'vitest';
import { buildPromptTaskInput, submissionError } from '../../../../src/renderer/utils/prompt-task';

describe('buildPromptTaskInput', () => {
  it('trims the prompt and targets the session', () => {
    expect(buildPromptTaskInput({ prompt: '  go ahead \n', cwd: ' /repo ', targetSessionId: 's1' }))
      .toEqual({ prompt: 'go ahead', cwd: '/repo', targetSessionId: 's1' });
  });

  it('includes the permission mode only when set', () => {
    expect(buildPromptTaskInput({ prompt: 'x', cwd: '/r', targetSessionId: 's1', permissionMode: 'plan' }))
      .toEqual({ prompt: 'x', cwd: '/r', targetSessionId: 's1', permissionMode: 'plan' });
    expect(buildPromptTaskInput({ prompt: 'x', cwd: '/r', targetSessionId: 's1', permissionMode: '' }))
      .not.toHaveProperty('permissionMode');
  });
});

describe('submissionError', () => {
  it('strips the IPC wrapper', () => {
    expect(submissionError(new Error("Error invoking remote method 'task:create': Error: boom"), 'fallback')).toBe('boom');
  });
  it('falls back when there is no message', () => {
    expect(submissionError(undefined, 'fallback')).toBe('fallback');
    expect(submissionError('plain', 'fallback')).toBe('plain');
  });
});
