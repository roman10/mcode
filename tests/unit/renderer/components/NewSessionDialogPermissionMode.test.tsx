// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import NewSessionDialog from '../../../../src/renderer/components/Sidebar/NewSessionDialog';

vi.mock('../../../../src/renderer/components/shared/Dialog', () => ({
  default: ({ open, title, children }: React.PropsWithChildren<{ open: boolean; title: string }>) =>
    open ? <section role="dialog" aria-label={title}>{children}</section> : null,
}));

let prefs: Record<string, string>;
let lastSessionMode: string | null;

beforeEach(() => {
  prefs = {};
  lastSessionMode = null;
  vi.stubGlobal('mcode', {
    accounts: { list: vi.fn(async () => []) },
    sessions: {
      getLastDefaults: vi.fn(async () => ({ cwd: '/project', permissionMode: lastSessionMode })),
    },
    preferences: {
      get: vi.fn(async (key: string) => prefs[key] ?? null),
      set: vi.fn(async (key: string, value: string) => { prefs[key] = value; }),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openDialog(onCreate = vi.fn(async () => {})): Promise<HTMLSelectElement> {
  await act(async () => {
    render(<NewSessionDialog open onCreate={onCreate} onOpenChange={() => {}} />);
  });
  return screen.getByLabelText<HTMLSelectElement>('Permission mode');
}

async function createWith(mode: string): Promise<void> {
  const select = await openDialog();
  fireEvent.change(select, { target: { value: mode } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Create Session/ })));
  cleanup();
}

it('first run still pre-selects the permissive preset', async () => {
  expect((await openDialog()).value).toBe('auto');
});

it('"CLI setting" sticks across dialog opens', async () => {
  await createWith('');
  expect(prefs['newSessionPermissionMode.claude']).toBe('');
  expect((await openDialog()).value).toBe('');
});

it('a later session created without a mode (task queue, fork, MCP) does not reset the choice', async () => {
  await createWith('plan');
  lastSessionMode = null; // newest DB row has no mode
  expect((await openDialog()).value).toBe('plan');
});

it('a failed create does not remember the choice', async () => {
  const select = await openDialog(vi.fn(async () => { throw new Error('nope'); }));
  fireEvent.change(select, { target: { value: 'plan' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Create Session/ })));
  expect(prefs['newSessionPermissionMode.claude']).toBeUndefined();
});

it('reopens with the last successfully created agent and honors explicit shortcuts', async () => {
  await openDialog();
  const agent = () => screen.getByLabelText<HTMLSelectElement>('Agent');
  expect(agent().value).toBe('claude');
  await act(async () => fireEvent.change(agent(), { target: { value: 'codex' } }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Create Session/ })));
  cleanup();

  await act(async () => {
    render(<NewSessionDialog open initialSessionType="copilot" onCreate={vi.fn()} onOpenChange={vi.fn()} />);
  });
  expect(agent().value).toBe('copilot');
  cleanup();

  await openDialog();
  expect(agent().value).toBe('codex');
});

it('falls back to Claude for a retired agent', async () => {
  prefs.newSessionLastAgent = 'gemini';
  await openDialog();
  expect(screen.getByLabelText<HTMLSelectElement>('Agent').value).toBe('claude');
});
