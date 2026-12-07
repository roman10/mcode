// @vitest-environment happy-dom
import { act, render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Command } from 'cmdk';
import { Provider } from '@radix-ui/react-tooltip';
import { makeSession } from '../../test-factories';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import PromptLibraryItems from '../../../../src/renderer/components/CommandPalette/PromptLibraryItems';
import type { SnippetEntry } from '../../../../src/shared/types';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows matching snippets while history loads and drops them when the project changes', async () => {
  const scan = vi.fn();
  const oldSnippet: SnippetEntry = {
    name: 'Deploy old project', description: '', body: 'old', variables: [],
    source: 'project', filePath: '/old/.mcode/snippets/deploy.md',
  };
  const nextScan = Promise.withResolvers<SnippetEntry[]>();
  scan.mockResolvedValueOnce([oldSnippet]).mockReturnValueOnce(nextScan.promise);
  vi.stubGlobal('mcode', {
    snippets: { scan },
    promptHistory: { recent: () => new Promise(() => {}) },
  });
  const sessions = [makeSession({ sessionId: 'a', cwd: '/old' }), makeSession({ sessionId: 'b', cwd: '/new' })];
  useSessionStore.getState().setSessions(sessions);
  useSessionStore.setState({ selectedSessionId: 'a' });

  render(<Provider><Command shouldFilter={false}><Command.List>
    <PromptLibraryItems query="Deploy" escapeOverrideRef={{ current: null }} onClose={() => {}} />
  </Command.List></Command></Provider>);
  expect(await screen.findByText(oldSnippet.name)).toBeTruthy();

  act(() => useSessionStore.setState({ selectedSessionId: 'b' }));
  expect(screen.queryByText(oldSnippet.name)).toBeNull();
  expect(scan).toHaveBeenLastCalledWith('/new');
  await act(async () => nextScan.resolve([{ ...oldSnippet, name: 'Deploy new project', filePath: '/new/deploy.md' }]));
  expect(screen.getByText('Deploy new project')).toBeTruthy();
});
