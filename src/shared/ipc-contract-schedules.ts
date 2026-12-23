import type { SetSessionScheduleInput } from './types-schedules';
import type { SessionInfo } from './types-sessions';

// ---------------------------------------------------------------------------
// Session schedule IPC channels. Changes reach the renderer as ordinary
// session updates (`SessionInfo.schedule`).
// ---------------------------------------------------------------------------

export interface SchedulesInvokeContract {
  /** Set or replace the session's schedule. */
  'schedules:set':     { params: [sessionId: string, input: SetSessionScheduleInput]; result: SessionInfo };
  'schedules:cancel':  { params: [sessionId: string]; result: SessionInfo };
  /** Fire the schedule immediately, as if it were due. */
  'schedules:run-now': { params: [sessionId: string]; result: SessionInfo };
}
