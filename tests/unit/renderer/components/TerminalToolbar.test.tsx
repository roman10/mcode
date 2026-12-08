// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TerminalToolbar from '../../../../src/renderer/components/SessionTile/TerminalToolbar';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { useDialogStore } from '../../../../src/renderer/stores/dialog-store';
import type { SessionInfo } from '../../../../src/shared/types';
import { makeSession } from '../../test-factories';

const mcode = {
  sessions: {
    kill: vi.fn(() => Promise.resolve()),
    setAutoClose: vi.fn(() => Promise.resolve()),
    setLabel: vi.fn(() => Promise.resolve()),
  },
};

beforeEach(() => {
  (window as unknown as { mcode: typeof mcode }).mcode = mcode;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useSessionStore.getState().setSessions([]);
  useDialogStore.setState({ showCreateTaskDialog: false, createTaskDefaults: null });
});

const longTool = 'mcp__plugin_playwright_playwright__browser_wait_for';
const activityTarget = 'playwright · browser_wait_for';

function renderToolbar(
  overrides: Partial<SessionInfo> = {},
  props: Partial<React.ComponentProps<typeof TerminalToolbar>> = {},
) {
  const session = makeSession({
    status: 'active',
    lastTool: longTool,
    lastActivity: { verb: '', target: activityTarget, state: 'running' },
    label: 'My session label',
    cwd: '/Users/me/code/storefront',
    ...overrides,
  });
  useSessionStore.getState().setSessions([session]);
  const handlers = { onClose: vi.fn(), onToggleMaximize: vi.fn(), onRefit: vi.fn() };
  render(
    <TooltipProvider>
      <TerminalToolbar sessionId={session.sessionId} isMaximized={false} isFocused={false}
        {...handlers} {...props} />
    </TooltipProvider>,
  );
  return { session, ...handlers };
}

function openMenu(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
  return screen.getByRole('menu', { name: 'More actions' });
}

describe('header hierarchy', () => {
  it('keeps the 32px header height', () => {
    renderToolbar();
    expect(screen.getByTestId('tile-header').className).toContain('h-8');
  });

  it('makes the label the most prominent, space-taking element', () => {
    renderToolbar();
    const label = screen.getByTestId('tile-label');
    expect(label.textContent).toBe('My session label');
    expect(label.className).toContain('truncate');
    expect(label.className).toContain('font-medium');
    expect(label.className).toContain('text-ui');
    expect(label.className).toMatch(/min-w-\[?\d/);
  });

  it('shows the project basename after the label, muted, with the full cwd in title', () => {
    renderToolbar();
    const project = screen.getByTestId('tile-project');
    expect(project.textContent).toBe('storefront');
    expect(project.getAttribute('title')).toBe('/Users/me/code/storefront');
    expect(project.className).toContain('text-text-muted');
    expect(project.className).toContain('truncate');
    const label = screen.getByTestId('tile-label');
    expect(label.compareDocumentPosition(project) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lets project and metadata yield before the label (higher shrink factor)', () => {
    renderToolbar();
    const shrinkOf = (el: HTMLElement): number => {
      const m = el.className.match(/shrink-\[(\d+)\]/);
      return m ? Number(m[1]) : el.className.includes('shrink-0') ? 0 : 1;
    };
    const label = screen.getByTestId('tile-label');
    const project = screen.getByTestId('tile-project');
    const tool = screen.getByTestId('tile-activity');
    expect(shrinkOf(project)).toBeGreaterThan(shrinkOf(label));
    expect(shrinkOf(tool)).toBeGreaterThan(shrinkOf(project));
  });

  it('truncates the activity line with a title and hides it when the header is narrow', () => {
    renderToolbar();
    const tool = screen.getByTestId('tile-activity');
    expect(tool.textContent).toBe(activityTarget);
    expect(tool.getAttribute('title')).toBe(activityTarget);
    expect(within(tool).getByText(activityTarget).className).toContain('truncate');
    expect(tool.className).toContain('min-w-0');
    expect(tool.className).toMatch(/max-w-/);
    expect(tool.className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(tool.className).toMatch(/@\w+:flex/);
    // Metadata sits after the label in reading order.
    const label = screen.getByTestId('tile-label');
    expect(label.compareDocumentPosition(tool) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows verb and target of a running tool', () => {
    renderToolbar({ lastTool: 'Bash', lastActivity: { verb: 'Run', target: 'pnpm test partner', state: 'running' } });
    const tool = screen.getByTestId('tile-activity');
    expect(tool.dataset.activityText).toBe('Run pnpm test partner');
    expect(within(tool).getByText('Run').className).toContain('text-text-muted');
    expect(within(tool).getByText('pnpm test partner').className).toContain('font-mono');
  });

  it('hides the activity line once the session ended', () => {
    renderToolbar({ status: 'ended' });
    expect(screen.queryByTestId('tile-activity')).toBeNull();
  });

  it('is a container so metadata can hide by header width', () => {
    renderToolbar();
    expect(screen.getByTestId('tile-header').className).toContain('@container');
  });

  it('exposes the status once, as the badge accessible name', () => {
    renderToolbar({ status: 'idle' });
    const header = screen.getByTestId('tile-header');
    expect(header.dataset.status).toBe('idle');
    // StatusBadge names its glyph; a second hidden status word would be read twice.
    const glyphs = header.querySelectorAll('[data-status-glyph]');
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0].getAttribute('role')).toBe('img');
    expect(glyphs[0].getAttribute('aria-label')).toBeTruthy();
    expect(header.querySelector('.sr-only')).toBeNull();
  });

  it('keeps the task badge and slash warning', async () => {
    const { useTaskStore } = await import('../../../../src/renderer/stores/task-store');
    const { useSlashCommandWarningStore } = await import('../../../../src/renderer/stores/slash-command-warning-store');
    useTaskStore.setState({
      tasks: {
        t1: { id: 't1', targetSessionId: 'test-session-1', status: 'pending' } as never,
      },
    });
    useSlashCommandWarningStore.setState({ warnings: { 'test-session-1': 'Unknown /foo' } });
    renderToolbar();
    expect(screen.getByText('1 task')).toBeTruthy();
    expect(screen.getByText('Slash warning')).toBeTruthy();
    useTaskStore.setState({ tasks: {} });
    useSlashCommandWarningStore.setState({ warnings: {} });
  });

  it('double-click on the label still starts an inline rename', () => {
    renderToolbar();
    fireEvent.doubleClick(screen.getByTestId('tile-label'));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Renamed' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mcode.sessions.setLabel).toHaveBeenCalledWith('test-session-1', 'Renamed');
  });
});

describe('actions', () => {
  it('keeps Maximize and Close as direct buttons that never shrink', () => {
    const { onClose, onToggleMaximize } = renderToolbar();
    const actions = screen.getByTestId('tile-actions');
    expect(actions.className).toContain('shrink-0');
    fireEvent.click(within(actions).getByRole('button', { name: 'Maximize tile' }));
    fireEvent.click(within(actions).getByRole('button', { name: 'Close tile' }));
    expect(onToggleMaximize).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('labels the maximize button Restore layout when maximized', () => {
    renderToolbar({}, { isMaximized: true });
    expect(screen.getByRole('button', { name: 'Restore layout' })).toBeTruthy();
  });

  it('moves Add task / auto-close / Refit / Kill into the More menu', () => {
    renderToolbar();
    for (const name of ['Add task', 'Enable auto-close', 'Refit terminal', 'Kill session']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    const trigger = screen.getByRole('button', { name: 'More actions' });
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    const menu = openMenu();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((el) => el.dataset.action)).toEqual(['add-task', 'auto-close', 'refit', 'kill']);
    expect(within(menu).getByRole('menuitem', { name: /Add task/ }).textContent).toContain('⌘⇧T');
    // ⌘⇧Q is the app menu's Quit-and-Kill-All accelerator: never advertise it here.
    expect(within(menu).getByRole('menuitem', { name: /Enable auto-close/ }).textContent).not.toContain('⌘⇧Q');
    expect(within(menu).getByRole('menuitem', { name: /Kill session/ }).textContent).toContain('⌘⇧W');
    expect(within(menu).getByRole('menuitem', { name: /Refit terminal/ })).toBeTruthy();
  });

  it('focuses the first menu item on open (keyboard reachable)', () => {
    renderToolbar();
    const menu = openMenu();
    expect(document.activeElement).toBe(within(menu).getAllByRole('menuitem')[0]);
  });

  it('runs each menu action', () => {
    const { onRefit } = renderToolbar();
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: /Refit terminal/ }));
    expect(onRefit).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: /Kill session/ }));
    expect(mcode.sessions.kill).toHaveBeenCalledWith('test-session-1');

    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: /Enable auto-close/ }));
    expect(mcode.sessions.setAutoClose).toHaveBeenCalledWith('test-session-1', true);

    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: /Add task/ }));
    expect(useDialogStore.getState().showCreateTaskDialog).toBe(true);
    expect(useDialogStore.getState().createTaskDefaults).toMatchObject({ targetSessionId: 'test-session-1' });
  });

  it('clicking the trigger again closes the menu', () => {
    renderToolbar();
    openMenu();
    const trigger = screen.getByRole('button', { name: 'More actions' });
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('omits task actions when the session cannot queue tasks and Kill once ended', () => {
    renderToolbar({ status: 'ended' });
    const items = within(openMenu()).getAllByRole('menuitem');
    expect(items.map((el) => el.dataset.action)).toEqual(['refit']);
  });

  it('shows enabled auto-close as a header chip and offers Disable in the menu', () => {
    renderToolbar({ autoClose: true });
    const chip = screen.getByTestId('tile-autoclose-chip');
    expect(chip.textContent).toContain('Auto-close');
    expect(within(openMenu()).getByRole('menuitem', { name: /Disable auto-close/ })).toBeTruthy();
  });

  it('shows no auto-close chip when disabled', () => {
    renderToolbar({ autoClose: false });
    expect(screen.queryByTestId('tile-autoclose-chip')).toBeNull();
  });

  it('de-emphasises actions on an unfocused tile but reveals them on hover and keyboard focus', () => {
    renderToolbar();
    const actions = screen.getByTestId('tile-actions');
    expect(actions.className).toMatch(/opacity-(\d+)/);
    expect(actions.className).toContain('group-hover/tile:opacity-100');
    expect(actions.className).toContain('focus-within:opacity-100');
  });

  it('shows actions at full strength on the focused tile', () => {
    renderToolbar({}, { isFocused: true });
    const actions = screen.getByTestId('tile-actions');
    expect(actions.className).toContain('opacity-100');
    expect(actions.className).not.toMatch(/(^|\s)opacity-[1-9]\d(\s|$)/);
  });
});

describe('focus and needs-you surface', () => {
  it('raises the focused header surface', () => {
    renderToolbar({}, { isFocused: true });
    expect(screen.getByTestId('tile-header').className).toContain('bg-bg-elevated');
  });

  it('keeps unfocused headers on the calmer panel surface', () => {
    renderToolbar();
    const header = screen.getByTestId('tile-header');
    expect(header.className).toContain('bg-bg-secondary');
    expect(header.className).not.toContain('bg-bg-elevated');
  });

  it('tints the header with the attention colour when the session needs the user', () => {
    renderToolbar({ attentionLevel: 'action', attentionReason: 'Permission: Bash' }, { isFocused: true });
    const header = screen.getByTestId('tile-header');
    expect(header.dataset.needsYou).toBe('true');
    expect(header.className).toContain('bg-status-attention/10');
  });

  it('treats status waiting as needs-you even without action attention', () => {
    renderToolbar({ status: 'waiting' });
    expect(screen.getByTestId('tile-header').dataset.needsYou).toBe('true');
  });

  it('does not tint the header for info-level attention', () => {
    renderToolbar({ attentionLevel: 'info', attentionReason: 'Finished' });
    const header = screen.getByTestId('tile-header');
    expect(header.dataset.needsYou).toBe('false');
    expect(header.className).not.toContain('bg-status-attention');
  });
});
