// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import KanbanFilePanel from '../../../../src/renderer/components/Kanban/KanbanFilePanel';
import { useEditorStore } from '../../../../src/renderer/stores/editor-store';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';
import { useSettingsStore } from '../../../../src/renderer/stores/settings-store';
import { defaultAppSettings } from '../../../../src/shared/app-settings';
import type { FileSaveResult } from '../../../../src/shared/types';

vi.mock('@uiw/react-codemirror', () => ({
  default: ({ value, onChange }: { value: string; onChange?: (value: string) => void }) =>
    <textarea aria-label="File editor" value={value} onChange={(event) => onChange?.(event.target.value)} />,
}));

const first = '/project/first.txt';
const second = '/project/second.txt';
const read = vi.fn();
const save = vi.fn();
const confirm = vi.fn();
const copy = vi.fn();

function editor(): HTMLTextAreaElement {
  return screen.getByRole('textbox', { name: 'File editor' }) as HTMLTextAreaElement;
}

async function loadPanel(): Promise<void> {
  render(<TooltipProvider><KanbanFilePanel /></TooltipProvider>);
  await screen.findByRole('textbox', { name: 'File editor' });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('confirm', confirm);
  vi.stubGlobal('mcode', {
    files: { read, save },
    layout: { save: vi.fn() },
    preferences: { set: vi.fn(async () => {}) },
  });
  vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(copy);
  read.mockImplementation(async (_cwd, filename) => ({ content: filename, language: '', version: filename }));
  useEditorStore.setState({ documents: new Map() });
  useSettingsStore.setState({ settings: { ...defaultAppSettings(), editorVimEnabled: true } });
  useLayoutStore.setState({
    viewMode: 'kanban',
    mosaicTree: null,
    maximizedTree: null,
    kanbanOpenFiles: [first, second],
    kanbanActiveFile: first,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('preserves a draft across Kanban tab switches and layout toggles', async () => {
  await loadPanel();
  fireEvent.change(editor(), { target: { value: 'draft text' } });
  fireEvent.click(screen.getByRole('button', { name: 'second.txt', exact: true }));
  await waitFor(() => expect(editor().value).toBe('second.txt'));
  fireEvent.click(screen.getByRole('button', { name: 'first.txt', exact: true }));
  expect(editor().value).toBe('draft text');
  expect(screen.getByTitle('Unsaved changes')).toBeTruthy();
  expect(confirm).not.toHaveBeenCalled();

  cleanup();
  useLayoutStore.getState().setViewMode('tiles');
  useLayoutStore.getState().setViewMode('kanban');
  await loadPanel();
  expect(editor().value).toBe('draft text');
  expect(read).toHaveBeenCalledTimes(2);
});

it('refreshes clean tabs from disk and preserves text typed during a refresh', async () => {
  await loadPanel();
  fireEvent.click(screen.getByRole('button', { name: 'second.txt', exact: true }));
  await waitFor(() => expect(editor().value).toBe('second.txt'));
  read.mockResolvedValueOnce({ content: 'agent edit', language: '', version: 'updated' });
  fireEvent.click(screen.getByRole('button', { name: 'first.txt', exact: true }));
  await waitFor(() => expect(editor().value).toBe('agent edit'));

  fireEvent.click(screen.getByRole('button', { name: 'second.txt', exact: true }));
  await waitFor(() => expect(editor().value).toBe('second.txt'));
  let complete!: (file: { content: string; language: string; version: string }) => void;
  read.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: 'first.txt', exact: true }));
  fireEvent.change(editor(), { target: { value: 'typed during refresh' } });
  await act(async () => complete({ content: 'another agent edit', language: '', version: 'latest' }));
  expect(editor().value).toBe('typed during refresh');
  expect(screen.getByTitle('Unsaved changes')).toBeTruthy();
});

it('guards tab close, Escape, and Tiling close and discards only when confirmed', async () => {
  await loadPanel();
  fireEvent.change(editor(), { target: { value: 'draft text' } });
  confirm.mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Close first.txt' }));
  fireEvent.keyDown(editor(), { key: 'Escape' });
  expect(useLayoutStore.getState().kanbanOpenFiles).toEqual([first, second]);
  expect(editor().value).toBe('draft text');
  expect(confirm).toHaveBeenCalledTimes(2);

  const tile = `file:${first}`;
  act(() => {
    useLayoutStore.setState({ mosaicTree: tile });
    useLayoutStore.getState().removeAnyTile(tile);
    useLayoutStore.getState().removeAllTiles();
  });
  expect(useLayoutStore.getState().mosaicTree).toBe(tile);
  expect(confirm).toHaveBeenCalledTimes(4);

  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Close first.txt' }));
  expect(useLayoutStore.getState().kanbanOpenFiles).toEqual([second]);
  expect(useEditorStore.getState().documents.has(first)).toBe(false);
});

it('keeps a conflicting draft available and requires confirmation to reload', async () => {
  save.mockResolvedValue({ status: 'conflict' });
  await loadPanel();
  fireEvent.change(editor(), { target: { value: 'my draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect((await screen.findByRole('alert')).textContent).toContain('The file changed on disk');
  expect(editor().value).toBe('my draft');
  expect(save).toHaveBeenCalledWith('/project', 'first.txt', 'my draft', 'first.txt');

  copy.mockResolvedValue(undefined);
  fireEvent.click(screen.getByRole('button', { name: 'Copy draft' }));
  expect(copy).toHaveBeenCalledWith('my draft');

  confirm.mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Reload from disk' }));
  expect(editor().value).toBe('my draft');
  expect(read).toHaveBeenCalledTimes(1);

  confirm.mockReturnValue(true);
  read.mockResolvedValue({ content: 'agent edit', language: '', version: 'updated' });
  fireEvent.click(screen.getByRole('button', { name: 'Reload from disk' }));
  await waitFor(() => expect(editor().value).toBe('agent edit'));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps typing during a save and uses the new version for the next save', async () => {
  let complete!: (result: FileSaveResult) => void;
  save.mockReturnValueOnce(new Promise<FileSaveResult>((resolve) => { complete = resolve; }));
  save.mockResolvedValue({ status: 'saved', version: 'final' });
  await loadPanel();

  fireEvent.change(editor(), { target: { value: 'draft at save' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.change(editor(), { target: { value: 'typed during save' } });
  fireEvent.click(screen.getByRole('button', { name: 'Close first.txt' }));
  expect(useLayoutStore.getState().kanbanOpenFiles).toContain(first);

  await act(async () => complete({ status: 'saved', version: 'after-save' }));
  expect(editor().value).toBe('typed during save');
  expect(screen.getByTitle('Unsaved changes')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByTitle('Unsaved changes')).toBeNull());
  expect(save).toHaveBeenLastCalledWith('/project', 'first.txt', 'typed during save', 'after-save');
});
