// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KanbanCard from '../../../../src/renderer/components/Kanban/KanbanCard';
import { usePermissionStore } from '../../../../src/renderer/stores/permission-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { makeSchedule, makeSession } from '../../test-factories';

const schedules = { set: vi.fn(), cancel: vi.fn(), runNow: vi.fn() };
const NOW = new Date(2026, 11, 23, 16, 20);
const at = new Date(2026, 11, 23, 18, 0).toISOString();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW });
  schedules.cancel.mockResolvedValue(undefined);
  schedules.runNow.mockResolvedValue(undefined);
  vi.stubGlobal('mcode', { schedules });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useSessionStore.getState().setSessions([]);
  usePermissionStore.setState({ bySession: {} });
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function renderCard(overrides: Parameters<typeof makeSession>[0]) {
  const session = makeSession({ sessionId: 's', label: 'Job', status: 'idle', ...overrides });
  useSessionStore.getState().setSessions([session]);
  const onSchedule = vi.fn();
  const onSelect = vi.fn();
  render(
    <TooltipProvider>
      <KanbanCard sessionId="s" shortTime="5m" isSelected={false} onSelect={onSelect} onExpand={vi.fn()}
        onKill={vi.fn()} onDelete={vi.fn()} onSchedule={onSchedule} />
    </TooltipProvider>,
  );
  return { onSchedule, onSelect };
}
const info = () => screen.queryByTestId('kanban-schedule');
const button = (name: string) => screen.queryByRole('button', { name });

describe('schedule line', () => {
  it('shows when, why and who set it, with the full prompt on hover', () => {
    const prompt = 'Compare canary error rate with stable.\nPromote only if I approve.';
    renderCard({ schedule: makeSchedule({ at, prompt, note: 'API quota resets' }) });
    expect(info()!.textContent).toContain('Today 18:00 · in 1h 40m');
    expect(screen.getByText('API quota resets')).toBeTruthy();
    expect(screen.getByText('set by agent')).toBeTruthy();
    expect(info()!.title).toContain(prompt);
    expect(info()!.title).toContain('API quota resets');
    expect(screen.getByRole('img', { name: 'Scheduled' }).getAttribute('data-status-glyph')).toBe('scheduled');
  });

  it('calls a schedule without a prompt a reminder', () => {
    renderCard({ schedule: makeSchedule({ at, prompt: null, setBy: 'user' }) });
    expect(screen.getByText('reminder, set by you')).toBeTruthy();
  });

  it('counts down on the shared tick and ends at "due now"', () => {
    renderCard({ schedule: makeSchedule({ at }) });
    act(() => { vi.setSystemTime(new Date(2026, 11, 23, 17, 55)); vi.advanceTimersByTime(30_000); });
    expect(info()!.textContent).toContain('in 5m');
    act(() => { vi.setSystemTime(new Date(2026, 11, 23, 18, 0, 5)); vi.advanceTimersByTime(30_000); });
    expect(info()!.textContent).toContain('Today 18:00 · due now');
  });

  it.each([
    ['active', 'none'],
    ['waiting', 'action'],
    ['idle', 'action'],
  ] as const)('is one compact line while the session is %s with %s attention', (status, attentionLevel) => {
    renderCard({ status, attentionLevel, schedule: makeSchedule({ at, note: 'API quota resets' }) });
    expect(info()!.dataset.compact).toBe('true');
    expect(info()!.textContent).toBe('Today 18:00 · in 1h 40m');
    expect(info()!.title).toContain('API quota resets');
  });

  it('is absent without a schedule', () => {
    renderCard({});
    expect(info()).toBeNull();
  });
});

describe('schedule actions', () => {
  it('offers Schedule on an unscheduled session', () => {
    const { onSchedule, onSelect } = renderCard({});
    fireEvent.click(button('Schedule Job')!);
    expect(onSchedule).toHaveBeenCalledWith('s', expect.any(HTMLButtonElement));
    expect(onSelect).not.toHaveBeenCalled();
    expect(button('Run Job now')).toBeNull();
    expect(button('Cancel schedule for Job')).toBeNull();
  });

  it('offers Run now, Edit and Cancel on a scheduled one', async () => {
    const { onSchedule, onSelect } = renderCard({ status: 'ended', schedule: makeSchedule({ at }) });
    expect(button('Schedule Job')).toBeNull();
    fireEvent.click(button('Edit schedule for Job')!);
    expect(onSchedule).toHaveBeenCalledWith('s', expect.any(HTMLButtonElement));
    await act(async () => { fireEvent.click(button('Run Job now')!); });
    expect(schedules.runNow).toHaveBeenCalledWith('s');
    await act(async () => { fireEvent.click(button('Cancel schedule for Job')!); });
    expect(schedules.cancel).toHaveBeenCalledWith('s');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('hides Schedule and Edit at a prompt, but still lets the wait be cancelled', () => {
    renderCard({ status: 'waiting', attentionLevel: 'action' });
    expect(button('Schedule Job')).toBeNull();
    cleanup();
    renderCard({ status: 'waiting', attentionLevel: 'action', schedule: makeSchedule({ at }) });
    expect(button('Edit schedule for Job')).toBeNull();
    expect(button('Cancel schedule for Job')).not.toBeNull();
  });

  it('runs once per click burst and shows why it failed', async () => {
    let reject!: (error: Error) => void;
    schedules.runNow.mockReturnValueOnce(new Promise((_, r) => { reject = r; }));
    renderCard({ schedule: makeSchedule({ at }) });
    fireEvent.click(button('Run Job now')!);
    fireEvent.click(button('Run Job now')!);
    expect(schedules.runNow).toHaveBeenCalledOnce();
    await act(async () => reject(new Error("Error invoking remote method 'schedules:run-now': Error: Cannot resume")));
    expect(screen.getByRole('alert').textContent).toBe('Cannot resume');

    await act(async () => { fireEvent.click(button('Run Job now')!); });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});
