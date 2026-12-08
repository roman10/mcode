// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import KanbanFilePanel from '../../../../src/renderer/components/Kanban/KanbanFilePanel';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';

vi.mock('@uiw/react-codemirror', () => ({
  default: ({ value }: { value: string }) => <pre>{value}</pre>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useLayoutStore.setState({ viewMode: 'tiles', kanbanOpenFiles: [], kanbanActiveFile: null });
});

it('opens separate staged, unstaged and historical diffs for one path in Kanban', async () => {
  const getDiffContent = vi.fn().mockResolvedValue({
    binary: false, originalContent: 'before', modifiedContent: 'after', language: '',
  });
  const getCommitFileDiff = vi.fn().mockResolvedValue({
    binary: false, originalContent: 'old', modifiedContent: 'historical content', language: '',
  });
  vi.stubGlobal('mcode', { git: { getDiffContent, getCommitFileDiff } });

  useLayoutStore.setState({ viewMode: 'kanban' });
  const store = useLayoutStore.getState();
  store.addDiffViewer('/repo/example.fixture', { repoRoot: '/repo', comparison: 'staged' });
  store.addDiffViewer('/repo/example.fixture', { repoRoot: '/repo', comparison: 'unstaged' });
  store.addDiffViewer('/repo/example.fixture', { repoRoot: '/repo', commitHash: '1234567890' });

  render(<TooltipProvider><KanbanFilePanel /></TooltipProvider>);
  expect(await screen.findByText('historical content')).toBeTruthy();
  expect(getCommitFileDiff).toHaveBeenCalledWith('/repo', '1234567890', 'example.fixture');

  fireEvent.click(screen.getByRole('button', { name: 'example.fixture · Staged' }));
  await waitFor(() => expect(getDiffContent).toHaveBeenLastCalledWith('/repo', '/repo/example.fixture', 'staged', undefined));

  fireEvent.click(screen.getByRole('button', { name: 'example.fixture · Unstaged' }));
  await waitFor(() => expect(getDiffContent).toHaveBeenLastCalledWith('/repo', '/repo/example.fixture', 'unstaged', undefined));
});
