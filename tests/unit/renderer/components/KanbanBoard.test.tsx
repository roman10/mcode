// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import KanbanLayout from '../../../../src/renderer/components/Kanban/KanbanLayout';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { makeSchedule, makeSession } from '../../test-factories';

/**
 * Card movement between columns. happy-dom has no layout, so a minimal one is
 * faked: the rendered columns share the board's width equally and each card is
 * 50px tall. That makes every column shift when Scheduled appears or goes.
 */
const BOARD_WIDTH = 1200;

function fakeRect(el: Element): DOMRect {
  const board = document.querySelector('[data-kanban-board]');
  const columns = [...(board?.children ?? [])];
  const width = BOARD_WIDTH / Math.max(columns.length, 1);
  const column = columns.findIndex((c) => c.contains(el));
  if (column < 0) return new DOMRect(0, 0, BOARD_WIDTH, 800);
  const card = el.closest('[data-kanban-session]');
  if (card) return new DOMRect(column * width, 40 + [...card.parentElement!.children].indexOf(card) * 50, width, 50);
  if (el.closest('[data-kanban-header]')) return new DOMRect(column * width, 0, width, 40);
  return new DOMRect(column * width, 0, width, 800);
}

interface FakeAnimation { keyframes: Keyframe[]; onfinish: (() => void) | null; cancel: ReturnType<typeof vi.fn> }
let glides: FakeAnimation[];

beforeEach(() => {
  glides = [];
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) { return fakeRect(this); });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) { return fakeRect(this).width; });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) { return fakeRect(this).height; });
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value(keyframes: Keyframe[]) {
      const animation: FakeAnimation = { keyframes, onfinish: null, cancel: vi.fn() };
      if (String(keyframes[0].transform).startsWith('translate')) glides.push(animation);
      return animation;
    },
  });
  vi.stubGlobal('mcode', { preferences: { set: vi.fn().mockResolvedValue(undefined) } });
  useLayoutStore.setState({ kanbanCompletedCollapsed: true, kanbanProject: null, kanbanExpandedSessionId: null });
});

afterEach(() => {
  cleanup();
  useSessionStore.getState().setSessions([]);
  delete (Element.prototype as { animate?: unknown }).animate;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderBoard(): HTMLElement {
  useSessionStore.getState().setSessions([
    makeSession({ sessionId: 'a', status: 'idle' }),
    makeSession({ sessionId: 'b', status: 'active' }),
  ]);
  return render(<TooltipProvider><KanbanLayout /></TooltipProvider>).container;
}

const update = (id: string, changes: Parameters<typeof makeSession>[0]) => act(() => {
  const { sessions, upsertSession } = useSessionStore.getState();
  upsertSession({ ...sessions[id], ...changes });
});
const card = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-kanban-session="${id}"]`)!;

it('glides a card into the Scheduled column that appears with it, and back out as it goes', () => {
  const container = renderBoard();

  // Ready is column 3 of 4 (x = 600); Scheduled becomes column 4 of 5 (x = 720).
  update('a', { schedule: makeSchedule() });
  expect(glides).toHaveLength(1);
  expect(glides[0].keyframes[0].transform).toBe('translate(-120px, 0px)');
  expect(card(container, 'a').closest('[data-kanban-column="scheduled"]')).not.toBeNull();
  expect(card(container, 'a').dataset.kanbanGliding).toBe('');
  act(() => glides[0].onfinish?.());
  expect('kanbanGliding' in card(container, 'a').dataset).toBe(false);

  update('a', { schedule: null });
  expect(container.querySelector('[data-kanban-column="scheduled"]')).toBeNull();
  expect(glides).toHaveLength(2);
  expect(glides[1].keyframes[0].transform).toBe('translate(120px, 0px)');
});

it('ends a glide with an outline when the appearing column moves its destination', () => {
  const container = renderBoard();
  update('b', { status: 'idle' });
  expect(card(container, 'b').dataset.kanbanGliding).toBe('');

  update('a', { schedule: makeSchedule() });
  expect(glides[0].cancel).toHaveBeenCalled();
  expect('kanbanGliding' in card(container, 'b').dataset).toBe(false);
  expect(card(container, 'b').dataset.kanbanArrival).toBe('ready');
  expect(card(container, 'a').dataset.kanbanGliding).toBe('');
});

it('retargets a card that leaves while still gliding into Scheduled', () => {
  const container = renderBoard();
  update('a', { schedule: makeSchedule() });
  update('a', { schedule: null, status: 'active' });
  expect(glides[0].cancel).toHaveBeenCalled();
  expect(glides).toHaveLength(2);
  expect(container.querySelectorAll('[data-kanban-gliding]')).toHaveLength(1);
  act(() => glides[1].onfinish?.());
  expect(container.querySelector('[data-kanban-gliding]')).toBeNull();
  expect(container.querySelector('[inert]')!.children).toHaveLength(0);
});
