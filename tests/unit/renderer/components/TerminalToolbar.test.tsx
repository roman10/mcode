// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import TerminalToolbar from '../../../../src/renderer/components/SessionTile/TerminalToolbar';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { makeSession } from '../../test-factories';

afterEach(() => {
  cleanup();
  useSessionStore.getState().setSessions([]);
});

const longTool = 'mcp__plugin_playwright_playwright__browser_wait_for';

function renderToolbar(status: 'active' | 'idle' = 'active') {
  const session = makeSession({ status, lastTool: longTool, label: 'My session label' });
  useSessionStore.getState().setSessions([session]);
  render(
    <TooltipProvider>
      <TerminalToolbar sessionId={session.sessionId} onClose={vi.fn()} isMaximized={false}
        onToggleMaximize={vi.fn()} onRefit={vi.fn()} />
    </TooltipProvider>,
  );
}

it('truncates lastTool with a title and keeps a minimum width on the label', () => {
  renderToolbar();
  const tool = screen.getByText(longTool);
  expect(tool.className).toContain('truncate');
  expect(tool.className).toMatch(/max-w-/);
  expect(tool.getAttribute('title')).toBe(longTool);
  const label = screen.getByText('My session label');
  expect(label.className).toContain('truncate');
  expect(label.className).toMatch(/min-w-\[?\d/);
  expect(label.className).toContain('flex-1');
});

it('never shrinks the action buttons', () => {
  renderToolbar();
  const actions = screen.getByRole('button', { name: 'Close tile' }).closest('div')!;
  expect(actions.className).toContain('shrink-0');
});

it('colours status text by the shared palette (active working, idle ready)', () => {
  renderToolbar('active');
  expect(screen.getByText('Active').className).toContain('text-status-working');
  cleanup();
  renderToolbar('idle');
  expect(screen.getByText('Idle').className).toContain('text-status-ready');
});
