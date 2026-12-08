// @vitest-environment happy-dom
import { Terminal } from '@xterm/xterm';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, expect, it } from 'vitest';
import SearchBar from '../../../../src/renderer/components/SessionTile/SearchBar';
import { useTerminalSearch } from '../../../../src/renderer/hooks/useTerminalSearch';

function TerminalFind({ terminal }: { terminal: Terminal }): React.JSX.Element {
  const search = useTerminalSearch();
  const { attach } = search;

  useEffect(() => attach(terminal), [attach, terminal]);

  return (
    <>
      <button onClick={search.open}>Open Find</button>
      {search.isOpen && (
        <SearchBar
          onFindNext={search.findNext}
          onFindPrevious={search.findPrevious}
          onClose={search.close}
          resultIndex={search.resultIndex}
          resultCount={search.resultCount}
        />
      )}
    </>
  );
}

afterEach(cleanup);

it.each([
  { buffer: 'normal', prefix: '' },
  { buffer: 'alternate', prefix: '\x1b[?1049h' },
])('reports xterm counts in both directions in the $buffer buffer', async ({ prefix }) => {
  const container = document.createElement('div');
  document.body.append(container);
  const terminal = new Terminal({ allowProposedApi: true });
  terminal.open(container);
  try {
    await new Promise<void>((resolve) => terminal.write(prefix + 'needle here\r\nneedle there', resolve));
    render(<TerminalFind terminal={terminal} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open Find' }));
    const input = screen.getByRole('textbox', { name: 'Find in terminal' });
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: 'needle' } });
    expect(screen.getByRole('status').textContent).toBe('1 of 2');
    expect(terminal.getSelection()).toBe('needle');

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('status').textContent).toBe('2 of 2');
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(screen.getByRole('status').textContent).toBe('1 of 2');

    fireEvent.change(input, { target: { value: 'missing' } });
    expect(screen.getByRole('status').textContent).toBe('No results');

    fireEvent.change(input, { target: { value: 'needle' } });
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.queryByRole('status')).toBeNull();
    expect(terminal.getSelection()).toBe('');

    fireEvent.change(input, { target: { value: 'needle' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Find in terminal' })).toBeNull();
    expect(terminal.getSelection()).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Open Find' }));
    expect(screen.queryByRole('status')).toBeNull();
  } finally {
    cleanup();
    terminal.dispose();
    container.remove();
  }
});
