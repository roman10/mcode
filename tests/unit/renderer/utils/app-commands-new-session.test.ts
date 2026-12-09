import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setupMcodeMock } from '../mock-mcode';

setupMcodeMock();

const { useDialogStore } = await import('../../../../src/renderer/stores/dialog-store');
const { executeAppCommand } = await import('../../../../src/renderer/utils/app-commands');

describe('new-session app commands', () => {
  beforeEach(() => {
    useDialogStore.setState({
      showNewSessionDialog: false,
      newSessionDialogType: 'claude',
    });
  });

  it('opens the generic dialog without an agent override', () => {
    executeAppCommand({ command: 'new-session' });
    const state = useDialogStore.getState();
    expect(state.showNewSessionDialog).toBe(true);
    expect(state.newSessionDialogType).toBeUndefined();
  });

  it('opens the dialog in Codex mode when requested', () => {
    executeAppCommand({ command: 'new-session', sessionType: 'codex' });
    const state = useDialogStore.getState();
    expect(state.showNewSessionDialog).toBe(true);
    expect(state.newSessionDialogType).toBe('codex');
  });

});
