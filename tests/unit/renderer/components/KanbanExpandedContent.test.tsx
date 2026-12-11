// @vitest-environment happy-dom
import { useEffect } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import KanbanExpandedContent from '../../../../src/renderer/components/Kanban/KanbanExpandedContent';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';

const events: string[] = [];

vi.mock('../../../../src/renderer/components/SessionTile/TerminalTile', () => ({
  default: function MockTile({ sessionId }: { sessionId: string }) {
    useEffect(() => {
      events.push('mount');
      return () => { events.push('unmount'); };
    }, []);
    return <div>{sessionId}</div>;
  },
}));
vi.mock('../../../../src/renderer/components/Kanban/KanbanFilePanel', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  events.length = 0;
  useLayoutStore.setState({ kanbanOpenFiles: [] });
});

// TerminalTile keeps per-session refs and state (previous status, resume form),
// so switching the expanded session must not reuse the instance.
it.each([[[]], [['/foo.ts']]])('remounts the tile when the expanded session changes (files: %j)', (files) => {
  useLayoutStore.setState({ kanbanOpenFiles: files });
  const { rerender } = render(<KanbanExpandedContent sessionId="a" />);
  rerender(<KanbanExpandedContent sessionId="b" />);
  expect(events).toEqual(['mount', 'unmount', 'mount']);
});
