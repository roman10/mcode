// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import NewSessionDialog from '../../../../src/renderer/components/Sidebar/NewSessionDialog';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';
import type { SessionDefaults } from '../../../../src/shared/types';

vi.mock('../../../../src/renderer/components/shared/Dialog', () => ({
  default: ({ open, title, children }: React.PropsWithChildren<{ open: boolean; title: string }>) =>
    open ? <section role="dialog" aria-label={title}>{children}</section> : null,
}));

const PROJECT = '/work/ic-photo';
let getLastDefaults: ReturnType<typeof vi.fn>;
let projectDefaults: SessionDefaults;

beforeEach(() => {
  projectDefaults = { cwd: '/work/ic-photo/app', effort: 'high', source: 'project' };
  getLastDefaults = vi.fn(async (_type?: string, projectPath?: string | null) =>
    projectPath ? projectDefaults : { cwd: '/global', effort: 'low', source: 'global' });
  vi.stubGlobal('mcode', {
    accounts: { list: vi.fn(async () => []) },
    sessions: { getLastDefaults },
    preferences: {
      get: vi.fn(async () => null),
      set: vi.fn(async () => {}),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useLayoutStore.setState({ viewMode: 'tiles', kanbanProject: null });
});

async function openDialog(): Promise<void> {
  await act(async () => {
    render(<NewSessionDialog open onCreate={vi.fn(async () => {})} onOpenChange={() => {}} />);
  });
}

const cwdInput = (): HTMLInputElement => screen.getByPlaceholderText<HTMLInputElement>('/path/to/project');
const sourceLine = (): HTMLElement | null => screen.queryByTestId('new-session-defaults-source');

it('uses the selected board project and says so', async () => {
  useLayoutStore.setState({ viewMode: 'kanban', kanbanProject: PROJECT });
  await openDialog();
  expect(getLastDefaults).toHaveBeenLastCalledWith('claude', PROJECT);
  expect(cwdInput().value).toBe('/work/ic-photo/app');
  expect(sourceLine()?.textContent).toContain("Defaults from ic-photo's last session");
});

it('explains when only the folder comes from the project', async () => {
  projectDefaults = { cwd: PROJECT, source: 'project-cwd' };
  useLayoutStore.setState({ viewMode: 'kanban', kanbanProject: PROJECT });
  await openDialog();
  expect(sourceLine()?.textContent).toContain('Folder from ic-photo · settings from your last Claude Code session');
});

it('claims only the folder when there are no settings to reuse', async () => {
  projectDefaults = { cwd: PROJECT, source: 'project-folder' };
  useLayoutStore.setState({ viewMode: 'kanban', kanbanProject: PROJECT });
  await openDialog();
  expect(cwdInput().value).toBe(PROJECT);
  expect(sourceLine()?.textContent).toContain('Folder from ic-photo');
  expect(sourceLine()?.textContent).not.toContain('settings');
  // No global session of this agent exists, so there is nothing to switch to.
  expect(screen.queryByRole('button', { name: 'Use global defaults' })).toBeNull();
});

it('"Use global defaults" refetches without the project and hides the line', async () => {
  useLayoutStore.setState({ viewMode: 'kanban', kanbanProject: PROJECT });
  await openDialog();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Use global defaults' })));
  expect(getLastDefaults).toHaveBeenLastCalledWith('claude', null);
  expect(cwdInput().value).toBe('/global');
  expect(sourceLine()).toBeNull();
});

it('keeps the project when switching agents', async () => {
  useLayoutStore.setState({ viewMode: 'kanban', kanbanProject: PROJECT });
  await openDialog();
  await act(async () => fireEvent.change(screen.getByLabelText('Agent'), { target: { value: 'codex' } }));
  expect(getLastDefaults).toHaveBeenLastCalledWith('codex', PROJECT);
});

it.each([null, ''])('uses global defaults when the board shows %j', async (kanbanProject) => {
  useLayoutStore.setState({ viewMode: 'kanban', kanbanProject });
  await openDialog();
  expect(getLastDefaults).toHaveBeenLastCalledWith('claude', null);
  expect(cwdInput().value).toBe('/global');
  expect(sourceLine()).toBeNull();
});

it('ignores a board project left set while in tiles view', async () => {
  useLayoutStore.setState({ viewMode: 'tiles', kanbanProject: PROJECT });
  await openDialog();
  expect(getLastDefaults).toHaveBeenLastCalledWith('claude', null);
  expect(cwdInput().value).toBe('/global');
  expect(sourceLine()).toBeNull();
});

it('disables creation while changing defaults even when the old folder is populated', async () => {
  useLayoutStore.setState({ viewMode: 'kanban', kanbanProject: PROJECT });
  await openDialog();
  let resolve!: (value: SessionDefaults) => void;
  getLastDefaults.mockReturnValueOnce(new Promise<SessionDefaults>(done => { resolve = done; }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Use global defaults' })));
  expect(cwdInput().value).toBe('/work/ic-photo/app');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Loading…' }).disabled).toBe(true);
  await act(async () => resolve({ cwd: '/global', source: 'global' }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Create Session/ }).disabled).toBe(false);
  expect(cwdInput().value).toBe('/global');
});
