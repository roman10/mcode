import type { SessionManager } from './session-manager';
import type { TaskQueue } from '../task-queue';
import {
  getDueScheduledSessions,
  getSessionRecord,
  setSessionSchedule,
} from './session-repository';
import { SCHEDULE_REMINDER_REASON } from '../../shared/constants';
import { parseZonedTime } from '../../shared/zoned-time';
import { logger } from '../logger';
import type {
  HookRuntimeInfo,
  SessionInfo,
  SessionSchedule,
  SessionScheduleSetBy,
  SetSessionScheduleInput,
} from '../../shared/types';

const POLL_INTERVAL_MS = 2000;
/** Below this, "late" is only polling delay and not worth telling the agent. */
const LATE_THRESHOLD_MS = 2 * 60_000;
const SCHEDULE_TOOL = 'session_schedule';

const pad = (n: number): string => String(n).padStart(2, '0');
const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function formatLocalTime(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())} UTC${zone}`;
}

function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes}m`;
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** The saved prompt, headed by the time it was planned for. */
export function buildScheduledPrompt(schedule: { at: string; prompt: string }, now: Date): string {
  // Any text before a slash command would turn it into an ordinary message.
  if (/^\/[\w:-]+(\s|$)/.test(schedule.prompt)) return schedule.prompt;
  const planned = new Date(schedule.at);
  const lateBy = now.getTime() - planned.getTime();
  const timing = lateBy >= LATE_THRESHOLD_MS ? `, sent ${formatDuration(lateBy)} late`
    : lateBy < 0 ? ', sent early' : '';
  return `[Scheduled by mcode for ${formatLocalTime(planned)}${timing}]\n\n${schedule.prompt}`;
}

/**
 * Parks sessions until a time. When a schedule is due, its prompt is handed to
 * the TaskQueue (which delivers it at the next idle moment), or, without a
 * prompt, the session asks for attention as a reminder.
 */
export class SessionScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly sessionManager: SessionManager,
    private readonly taskQueue: TaskQueue,
    private readonly getHookRuntimeInfo: () => HookRuntimeInfo,
    /** Tool names of the permission requests mcode holds open for a session. */
    private readonly getPendingPermissionTools: (sessionId: string) => string[],
  ) {}

  /** Fire whatever came due while mcode was closed, then keep polling. */
  start(): void {
    if (this.timer) return;
    this.fireDue();
    // Compares wall-clock time on every tick, so a Mac that slept through the
    // planned time catches up on the first tick after waking.
    this.timer = setInterval(() => this.fireDue(), POLL_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Set or replace the session's schedule. */
  set(sessionId: string, input: SetSessionScheduleInput, setBy: SessionScheduleSetBy): SessionInfo {
    const session = this.requireSession(sessionId);
    const at = parseZonedTime(input.at);
    if (Date.parse(at) <= Date.now()) {
      throw new Error(`The scheduled time must be in the future (got ${at}, now ${new Date().toISOString()})`);
    }
    if (this.isAtPrompt(session, setBy)) {
      throw new Error('This session is waiting for an answer. Answer its prompt first, then schedule it.');
    }

    const prompt = input.prompt?.trim() || null;
    if (prompt) {
      try {
        this.taskQueue.validate({ prompt, cwd: session.cwd, targetSessionId: sessionId });
      } catch (err) {
        throw new Error(
          `A prompt cannot be scheduled for this session: ${errorMessage(err)}. ` +
          'Leave the prompt out to get a reminder instead.',
          { cause: err },
        );
      }
    }

    setSessionSchedule(sessionId, { at, prompt, note: input.note?.trim() || null, setBy });
    logger.info('schedule', 'Session scheduled', { sessionId, at, hasPrompt: prompt !== null, setBy });
    // "Finished, awaiting input" no longer holds: the session waits for a clock.
    if (session.status !== 'waiting' && session.attentionLevel === 'action') {
      this.sessionManager.clearAttention(sessionId);
    }
    return this.changed(sessionId);
  }

  cancel(sessionId: string): SessionInfo {
    if (this.requireSession(sessionId).schedule) {
      setSessionSchedule(sessionId, null);
      logger.info('schedule', 'Schedule cancelled', { sessionId });
    }
    return this.changed(sessionId);
  }

  /** Fire the schedule immediately. Throws, with the schedule unchanged, when that is not possible. */
  runNow(sessionId: string): SessionInfo {
    const session = this.requireSession(sessionId);
    if (!session.schedule) throw new Error('This session has no schedule');
    const notReady = this.notReadyReason(session, session.schedule);
    if (notReady) throw new Error(`Cannot run the schedule now: ${notReady}`);
    if (session.schedule.prompt === null) {
      this.remind(sessionId, session.schedule);
    } else {
      // The user is looking, so a failure is reported to them and the schedule stays.
      this.queuePrompt(session, session.schedule.at, session.schedule.prompt);
    }
    return this.requireSession(sessionId);
  }

  /** Fire every due schedule. Sessions that are not ready are retried on the next tick. */
  fireDue(): void {
    for (const session of getDueScheduledSessions(new Date().toISOString())) {
      if (!session.schedule || this.notReadyReason(session, session.schedule)) continue;
      try {
        this.fire(session, session.schedule);
      } catch (err) {
        logger.error('schedule', 'Failed to fire schedule', { sessionId: session.sessionId, error: errorMessage(err) });
      }
    }
  }

  private fire(session: SessionInfo, schedule: SessionSchedule): void {
    const { sessionId } = session;
    const { prompt } = schedule;
    if (prompt === null) {
      this.remind(sessionId, schedule);
      return;
    }
    try {
      this.queuePrompt(session, schedule.at, prompt);
    } catch (err) {
      const error = errorMessage(err);
      logger.warn('schedule', 'Scheduled prompt failed', { sessionId, error });
      this.taskQueue.recordUndelivered(
        { prompt, cwd: session.cwd, targetSessionId: sessionId },
        error,
        () => setSessionSchedule(sessionId, null),
      );
    }
  }

  private remind(sessionId: string, schedule: SessionSchedule): void {
    setSessionSchedule(sessionId, null, {
      attentionLevel: 'action',
      attentionReason: `${SCHEDULE_REMINDER_REASON}${schedule.note ? `: ${schedule.note}` : ''}`,
    });
    logger.info('schedule', 'Reminder raised', { sessionId });
    this.changed(sessionId);
  }

  /** Hand the prompt to the TaskQueue and clear the schedule. When this throws, neither happened. */
  private queuePrompt(session: SessionInfo, at: string, prompt: string): void {
    const { sessionId } = session;
    try {
      this.taskQueue.create(
        {
          prompt: buildScheduledPrompt({ at, prompt }, new Date()),
          cwd: session.cwd,
          targetSessionId: sessionId,
        },
        () => setSessionSchedule(sessionId, null),
      );
    } catch (err) {
      if (this.sessionManager.get(sessionId)?.schedule) throw err;
      // The error came after the commit, so the prompt is safely queued.
      logger.warn('schedule', 'Error after queueing a scheduled prompt', { sessionId, error: errorMessage(err) });
    }
    logger.info('schedule', 'Schedule fired', { sessionId, at });
    this.changed(sessionId);
  }

  /** Why a due schedule has to wait for a passing state of the session or app; null when it can fire. */
  private notReadyReason(session: SessionInfo, schedule: SessionSchedule): string | null {
    // Attention raised now would be wiped by the reconnect or by SessionStart.
    if (session.status === 'detached') return 'mcode is still reconnecting to the session';
    if (session.status === 'starting') return 'the session is still starting';
    // It already needs the user, for a reason that must not be overwritten.
    if (session.status === 'waiting') return 'the session is waiting for an answer; answer its prompt first';
    if (schedule.prompt !== null && this.getHookRuntimeInfo().state === 'initializing') return 'mcode is still starting';
    return null;
  }

  private isAtPrompt(session: SessionInfo, setBy: SessionScheduleSetBy): boolean {
    const tools = this.getPendingPermissionTools(session.sessionId);
    // While detached, the status from before the detach is the real one.
    const status = session.status === 'detached'
      ? getSessionRecord(session.sessionId)?.pre_detach_status
      : session.status;
    if (status !== 'waiting' && tools.length === 0) return false;
    // An agent's own session_schedule call may itself have needed permission.
    // The session reads as `waiting` until that call returns, but the call
    // running at all proves the prompt was answered.
    const isScheduleCall = (tool: string | null): boolean => tool?.endsWith(SCHEDULE_TOOL) ?? false;
    return !(setBy === 'agent' && isScheduleCall(session.lastTool) && tools.every(isScheduleCall));
  }

  private changed(sessionId: string): SessionInfo {
    this.sessionManager.broadcastSessionUpdate(sessionId);
    return this.requireSession(sessionId);
  }

  private requireSession(sessionId: string): SessionInfo {
    const session = this.sessionManager.get(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    return session;
  }
}
