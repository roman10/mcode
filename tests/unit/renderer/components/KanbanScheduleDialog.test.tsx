// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KanbanLayout from '../../../../src/renderer/components/Kanban/KanbanLayout';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { makeSchedule, makeSession } from '../../test-factories';

const set = vi.fn();
const localIso = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 23, 16, 20) });
  set.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('mcode', { schedules: { set, cancel: vi.fn(), runNow: vi.fn() } });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useSessionStore.getState().setSessions([]);
  vi.unstubAllGlobals();
});

/** Opens the dialog from the card on the real board. */
function open(overrides: Parameters<typeof makeSession>[0] = {}): HTMLElement {
  useSessionStore.getState().setSessions([makeSession({ sessionId: 's', label: 'Job', status: 'idle', ...overrides })]);
  render(<TooltipProvider><KanbanLayout /></TooltipProvider>);
  const trigger = screen.getByRole('button', { name: overrides.schedule ? 'Edit schedule for Job' : 'Schedule Job' });
  fireEvent.click(trigger);
  return trigger;
}
const time = () => screen.getByLabelText<HTMLInputElement>('Time');
const note = () => screen.getByLabelText<HTMLInputElement>('Note');
const prompt = () => screen.getByLabelText<HTMLTextAreaElement>('Prompt to send then');
const preset = (name: string) => screen.queryByRole('button', { name });
const submit = () => act(async () => { fireEvent.submit(time().form!); });

describe('schedule dialog', () => {
  it('starts at tomorrow morning and sends UTC with the trimmed note and prompt', async () => {
    const trigger = open();
    expect(screen.getByRole('dialog', { name: 'Schedule “Job”' })).toBeTruthy();
    expect(time().value).toBe('2026-12-24T09:00');
    expect(preset('Tomorrow 09:00')!.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Tomorrow 09:00 · in 16h 40m')).toBeTruthy();
    fireEvent.change(note(), { target: { value: ' Canary needs a night ' } });
    fireEvent.change(prompt(), { target: { value: ' Compare the rates ' } });
    await submit();
    expect(set).toHaveBeenCalledWith('s', {
      at: localIso(2026, 11, 24, 9, 0), note: 'Canary needs a night', prompt: 'Compare the rates',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('fills the time from presets and unselects them on a manual change', async () => {
    open();
    fireEvent.click(preset('In 1 hour')!);
    expect(time().value).toBe('2026-12-23T17:20');
    fireEvent.click(preset('Today 18:00')!);
    expect(time().value).toBe('2026-12-23T18:00');
    fireEvent.click(preset('Next Monday 09:00')!);
    expect(time().value).toBe('2026-12-28T09:00');
    fireEvent.change(time(), { target: { value: '2026-12-25T07:30' } });
    expect(preset('Next Monday 09:00')!.getAttribute('aria-pressed')).toBe('false');
    await submit();
    expect(set).toHaveBeenCalledWith('s', { at: localIso(2026, 11, 25, 7, 30), note: null, prompt: null });
  });

  it('omits Today 18:00 in the evening', () => {
    vi.setSystemTime(new Date(2026, 11, 23, 18, 30));
    open();
    expect(preset('Today 18:00')).toBeNull();
    expect(preset('Tomorrow 09:00')).not.toBeNull();
  });

  it('labels the outcome: a prompt is scheduled, an empty one is a reminder', () => {
    open();
    expect(screen.getByText(/Leave the prompt empty to get a reminder/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Set reminder/ })).toBeTruthy();
    fireEvent.change(prompt(), { target: { value: 'Go on' } });
    expect(screen.getByRole('button', { name: /^Schedule/ })).toBeTruthy();
  });

  it.each([
    ['2026-12-23T16:00', 'Pick a time in the future.'],
    ['', 'Pick a date and time.'],
  ])('refuses %j without calling the backend', async (value, message) => {
    open();
    fireEvent.change(time(), { target: { value } });
    await submit();
    expect(screen.getByRole('alert').textContent).toBe(message);
    expect(set).not.toHaveBeenCalled();
  });

  it('shows a backend error inline and keeps what was typed', async () => {
    set.mockRejectedValueOnce(new Error("Error invoking remote method 'schedules:set': Error: Session is at a prompt"));
    open();
    fireEvent.change(note(), { target: { value: 'Keep me' } });
    await submit();
    expect(screen.getByRole('alert').textContent).toBe('Session is at a prompt');
    expect(note().value).toBe('Keep me');
    await submit();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('submits with Cmd/Ctrl+Enter from the prompt', async () => {
    open();
    await act(async () => { fireEvent.keyDown(prompt(), { key: 'Enter', metaKey: true, ctrlKey: true }); });
    expect(set).toHaveBeenCalledOnce();
  });

  it('prefills an edit and keeps the exact time unless it is changed', async () => {
    const at = new Date(2026, 11, 28, 8, 30, 42).toISOString();
    open({ schedule: makeSchedule({ at, note: 'After the holiday', prompt: 'Send it' }) });
    expect(screen.getByRole('dialog', { name: 'Edit schedule for “Job”' })).toBeTruthy();
    expect(time().value).toBe('2026-12-28T08:30');
    expect(note().value).toBe('After the holiday');
    expect(prompt().value).toBe('Send it');
    fireEvent.change(note(), { target: { value: 'New note' } });
    await submit();
    expect(set).toHaveBeenCalledWith('s', { at, note: 'New note', prompt: 'Send it' });
  });

  it.each([
    { sessionType: 'claude' as const, hookMode: 'fallback' as const },
    { sessionType: 'codex' as const, hookMode: 'fallback' as const },
  ])('offers only a reminder to a session that cannot take prompts (%o)', async (overrides) => {
    open({ ...overrides, schedule: makeSchedule({ prompt: 'Left over' }) });
    expect(screen.queryByLabelText('Prompt to send then')).toBeNull();
    expect(screen.getByText(/cannot receive prompts from mcode/)).toBeTruthy();
    await submit();
    expect(set).toHaveBeenCalledWith('s', expect.objectContaining({ prompt: null }));
  });
});
