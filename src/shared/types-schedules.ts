// --- Session schedules ---

export type SessionScheduleSetBy = 'user' | 'agent';

/** A session parked until a time. At most one per session. */
export interface SessionSchedule {
  /** UTC ISO 8601 (always ends in Z). */
  at: string;
  /** Sent to the session when due. Null = reminder only: the session goes to Needs Attention. */
  prompt: string | null;
  /** Why the session is parked, shown on its card. */
  note: string | null;
  setBy: SessionScheduleSetBy;
}

export interface SetSessionScheduleInput {
  /** ISO 8601 with an explicit offset or Z, in the future. */
  at: string;
  prompt?: string | null;
  note?: string | null;
}
