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
import { vi, afterEach, beforeEach, expect, it } from 'vitest';
import StatusBar from '../../../../src/renderer/components/BottomPanel/StatusBar';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { makeSchedule, makeSession } from '../../test-factories';

beforeEach(() => useLayoutStore.setState({ viewMode: 'tiles' }));
afterEach(() => {
  cleanup();
  useSessionStore.getState().setSessions([]);
});

const renderBar = () => render(<TooltipProvider><StatusBar /></TooltipProvider>);
const count = (id: string) => screen.getByTestId(id).getAttribute('data-count');

it('is always present and shows zero counts for an empty fleet', () => {
  renderBar();
  expect(screen.getByTestId('status-bar')).toBeTruthy();
  expect(count('fleet-needs-you')).toBe('0');
  expect(count('fleet-working')).toBe('0');
  expect(count('fleet-ready')).toBe('0');
  expect(screen.getByTestId('fleet-needs-you').className).toContain('text-text-muted');
});

it('counts a mixed set using the Kanban grouping, labelled in words', () => {
  useSessionStore.getState().setSessions([
    makeSession({ sessionId: 'a', status: 'waiting' }),
    makeSession({ sessionId: 'b', status: 'idle', attentionLevel: 'action' }),
    makeSession({ sessionId: 'c', status: 'active' }),
    makeSession({ sessionId: 'd', status: 'starting' }),
    makeSession({ sessionId: 'e', status: 'active' }),
    makeSession({ sessionId: 'f', status: 'idle' }),
    makeSession({ sessionId: 'g', status: 'ended' }),
  ]);
  renderBar();
  expect(count('fleet-needs-you')).toBe('2');
  expect(count('fleet-working')).toBe('3');
  expect(count('fleet-ready')).toBe('1');
  expect(screen.getByTestId('fleet-needs-you').textContent).toContain('need you');
  expect(screen.getByTestId('fleet-needs-you').className).toContain('text-status-attention');
  expect(screen.getByTestId('fleet-working').className).toContain('text-status-working');
});

it('counts scheduled sessions only when there are some', () => {
  renderBar();
  expect(screen.queryByTestId('fleet-scheduled')).toBeNull();
  cleanup();
  useSessionStore.getState().setSessions([
    makeSession({ sessionId: 'a', status: 'idle', schedule: makeSchedule() }),
    makeSession({ sessionId: 'b', status: 'ended', schedule: makeSchedule() }),
    makeSession({ sessionId: 'c', status: 'active', schedule: makeSchedule() }),
    makeSession({ sessionId: 'd', status: 'idle' }),
  ]);
  renderBar();
  expect(screen.getByTestId('fleet-scheduled').textContent).toBe('2 scheduled');
  expect(screen.getByTestId('fleet-scheduled').className).toContain('text-status-scheduled');
  expect(count('fleet-working')).toBe('1');
  expect(count('fleet-ready')).toBe('1');
});

it('leaves terminal sessions out of the counts unless the board shows them', () => {
  useSessionStore.getState().setSessions([
    makeSession({ sessionId: 'c', status: 'idle' }),
    makeSession({ sessionId: 't', status: 'idle', sessionType: 'terminal' }),
  ]);
  useLayoutStore.setState({ kanbanShowTerminals: false });
  renderBar();
  expect(count('fleet-ready')).toBe('1');
  cleanup();
  useLayoutStore.setState({ kanbanShowTerminals: true });
  renderBar();
  expect(count('fleet-ready')).toBe('2');
  useLayoutStore.setState({ kanbanShowTerminals: false });
});

it('clicking "need you" switches to the Board view', () => {
  renderBar();
  fireEvent.click(screen.getByTestId('fleet-needs-you'));
  expect(useLayoutStore.getState().viewMode).toBe('kanban');
});
