import { describe, it, expect } from 'vitest';
import {
  pickDialogPermissionMode,
  rememberedPermissionModeKey,
} from '../../../../src/renderer/utils/new-session-permission-mode';

describe('pickDialogPermissionMode', () => {
  it('uses the mode last chosen in the dialog over the latest session row', () => {
    expect(pickDialogPermissionMode('claude', 'plan', null)).toBe('plan');
    expect(pickDialogPermissionMode('claude', 'plan', 'auto')).toBe('plan');
  });

  it('keeps "CLI setting" when that was the last dialog choice', () => {
    // Before: a stored "" read back as NULL and fell through to the permissive preset.
    expect(pickDialogPermissionMode('claude', '', null)).toBe('');
    expect(pickDialogPermissionMode('agy', '', null)).toBe('');
  });

  it('carries bypass-type modes like any other choice', () => {
    expect(pickDialogPermissionMode('claude', 'bypassPermissions', null)).toBe('bypassPermissions');
  });

  it('without a dialog choice, falls back to the latest session, then the permissive preset', () => {
    expect(pickDialogPermissionMode('claude', null, 'acceptEdits')).toBe('acceptEdits');
    expect(pickDialogPermissionMode('claude', null, null)).toBe('auto');
    expect(pickDialogPermissionMode('agy', null, null)).toBe('skipPermissions');
  });

  it('ignores remembered or stored modes the agent does not support', () => {
    expect(pickDialogPermissionMode('codex', 'plan', null)).toBe('fullAuto');
    expect(pickDialogPermissionMode('codex', null, 'plan')).toBe('fullAuto');
  });

  it('agents without permission modes always get ""', () => {
    expect(pickDialogPermissionMode('gemini', null, null)).toBe('');
  });

  it('remembers per agent', () => {
    expect(rememberedPermissionModeKey('claude')).not.toBe(rememberedPermissionModeKey('codex'));
  });
});
