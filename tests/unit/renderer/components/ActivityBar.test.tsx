// @vitest-environment happy-dom

// format-shortcut reads window.mcode at import time, so install the bridge before any import.
vi.hoisted(() => {
  (window as unknown as { mcode: unknown }).mcode = {
    app: { getPlatform: () => 'darwin' },
    preferences: { set: () => Promise.resolve() },
  };
});
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ActivityBar from '../../../../src/renderer/components/Sidebar/ActivityBar';

afterEach(cleanup);

function renderBar(props: Partial<React.ComponentProps<typeof ActivityBar>> = {}) {
  const onTabSelect = vi.fn();
  render(
    <TooltipProvider>
      <ActivityBar
        activeTab="sessions" panelCollapsed={false} onTabSelect={onTabSelect}
        onSettingsClick={vi.fn()} onAccountsClick={vi.fn()}
        attentionCount={3} changesCount={5} todoCount={2} {...props}
      />
    </TooltipProvider>,
  );
  return { onTabSelect };
}

it('only the attention badge is a filled pill; counts are quiet numerals', () => {
  renderBar();
  expect(screen.getByTestId('activity-badge-sessions').className).toContain('bg-status-attention');
  for (const tab of ['changes', 'todos']) {
    const badge = screen.getByTestId(`activity-badge-${tab}`);
    expect(badge.getAttribute('data-tone')).toBe('quiet');
    expect(badge.className).toContain('text-text-muted');
    expect(badge.className).not.toMatch(/bg-accent|rounded-full/);
  }
});

it('tabs have accessible names and aria-pressed reflects the active tab', () => {
  renderBar();
  const sessions = screen.getByRole('button', { name: /^Sessions, 3 need attention/ });
  expect(sessions.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Changes, 5' }).getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Profiles' })).toBeTruthy();
});

it('no tab is pressed while the panel is collapsed; click selects a tab', () => {
  const { onTabSelect } = renderBar({ panelCollapsed: true });
  expect(screen.getByTestId('activity-tab-sessions').getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(screen.getByTestId('activity-tab-search'));
  expect(onTabSelect).toHaveBeenCalledWith('search');
});

it('keeps the settings update dot', () => {
  renderBar({ updateBadge: true });
  expect(screen.getByRole('button', { name: 'Settings, update available' })).toBeTruthy();
});
