// @vitest-environment happy-dom

// format-shortcut reads window.mcode at import time, so install the bridge before any import.
vi.hoisted(() => {
  (window as unknown as { mcode: unknown }).mcode = {
    app: { getPlatform: () => 'darwin' },
    preferences: { set: () => Promise.resolve() },
  };
});
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { vi, afterEach, beforeEach, expect, it } from 'vitest';
import TitleBar from '../../../../src/renderer/components/TitleBar';
import { useDialogStore } from '../../../../src/renderer/stores/dialog-store';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';

beforeEach(() => {
  useLayoutStore.setState({ viewMode: 'tiles' });
  useDialogStore.getState().setShowNewSessionDialog(false);
});
afterEach(cleanup);

it('view switch reflects the current mode via aria-pressed', () => {
  render(<TitleBar />);
  expect(screen.getByTestId('view-switch-tiles').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('view-switch-board').getAttribute('aria-pressed')).toBe('false');
});

it('clicking Board switches the layout store to kanban and Tiles switches back', () => {
  render(<TitleBar />);
  fireEvent.click(screen.getByTestId('view-switch-board'));
  expect(useLayoutStore.getState().viewMode).toBe('kanban');
  expect(screen.getByTestId('view-switch-board').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByTestId('view-switch-tiles'));
  expect(useLayoutStore.getState().viewMode).toBe('tiles');
});

it('New session opens the new session dialog', () => {
  render(<TitleBar />);
  fireEvent.click(screen.getByTestId('titlebar-new-session'));
  expect(useDialogStore.getState().showNewSessionDialog).toBe(true);
});

it('search button keeps its aria-label and reads as search', () => {
  render(<TitleBar />);
  const btn = screen.getByRole('button', { name: 'Search files and commands' });
  expect(btn.textContent).toContain('Search files and commands');
});

it('minimal mode hides the app controls but keeps search', () => {
  render(<TitleBar minimal />);
  expect(screen.queryByTestId('view-switch')).toBeNull();
  expect(screen.queryByTestId('titlebar-new-session')).toBeNull();
  expect(screen.getByTestId('titlebar-search')).toBeTruthy();
});
