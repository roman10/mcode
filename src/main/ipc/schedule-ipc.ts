import type { SessionScheduler } from '../session/session-scheduler';
import { typedHandle } from '../ipc-helpers';

export function registerScheduleIpc(scheduler: SessionScheduler): void {
  typedHandle('schedules:set', (sessionId, input) => scheduler.set(sessionId, input, 'user'));
  typedHandle('schedules:cancel', (sessionId) => scheduler.cancel(sessionId));
  typedHandle('schedules:run-now', (sessionId) => scheduler.runNow(sessionId));
}
