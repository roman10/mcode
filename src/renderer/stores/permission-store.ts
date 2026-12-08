import { create } from 'zustand';
import type { PendingPermission, PermissionDecision, PermissionRespondResult } from '@shared/types';

/**
 * Claude permission prompts that main is holding open, keyed by session, plus
 * the transient UI state of answering them (in-flight clicks, brief notices).
 * Fed by the `permission:changed` push (see useSessionSubscriptions). Memory
 * only: tool inputs may carry secrets and are never persisted.
 */

/** How long a notice ("Answered in terminal") stays up. */
export const PERMISSION_NOTICE_MS = 3000;
export const ANSWERED_ELSEWHERE_NOTICE = 'Answered in terminal';
export const SEND_FAILED_NOTICE = 'Couldn’t send — answer in the terminal';

const EMPTY: readonly PendingPermission[] = [];

interface PermissionState {
  bySession: Record<string, PendingPermission[]>;
  /** requestId → decision being sent (buttons disabled, progress shown). */
  sending: Record<string, PermissionDecision>;
  /** sessionId → brief notice about the last answer attempt. */
  notices: Record<string, string>;

  /** Replace everything with main's current list. */
  setRequests(requests: PendingPermission[]): void;
  /** Answer a request. Null when ignored (already in flight) or the send failed. */
  respond(sessionId: string, requestId: string, decision: PermissionDecision): Promise<PermissionRespondResult | null>;
}

const noticeTimers = new Map<string, ReturnType<typeof setTimeout>>();

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

function removeRequest(bySession: Record<string, PendingPermission[]>, sessionId: string, requestId: string) {
  const remaining = (bySession[sessionId] ?? []).filter((p) => p.requestId !== requestId);
  return remaining.length > 0 ? { ...bySession, [sessionId]: remaining } : without(bySession, sessionId);
}

export const usePermissionStore = create<PermissionState>((set, get) => {
  const showNotice = (sessionId: string, text: string): void => {
    clearTimeout(noticeTimers.get(sessionId));
    set((s) => ({ notices: { ...s.notices, [sessionId]: text } }));
    noticeTimers.set(sessionId, setTimeout(() => {
      noticeTimers.delete(sessionId);
      set((s) => ({ notices: without(s.notices, sessionId) }));
    }, PERMISSION_NOTICE_MS));
  };

  return {
    bySession: {},
    sending: {},
    notices: {},

    setRequests: (requests) => set((s) => {
      const bySession: Record<string, PendingPermission[]> = {};
      for (const request of [...requests].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
        (bySession[request.sessionId] ??= []).push(request);
      }
      const live = new Set(requests.map((r) => r.requestId));
      const sending = Object.fromEntries(Object.entries(s.sending).filter(([id]) => live.has(id)));
      // A fresh request makes an old "answered in terminal" notice irrelevant.
      let notices = s.notices;
      for (const sessionId of Object.keys(bySession)) {
        if (sessionId in notices) {
          clearTimeout(noticeTimers.get(sessionId));
          noticeTimers.delete(sessionId);
          notices = without(notices, sessionId);
        }
      }
      return { bySession, sending, notices };
    }),

    respond: async (sessionId, requestId, decision) => {
      if (get().sending[requestId]) return null;
      set((s) => ({ sending: { ...s.sending, [requestId]: decision } }));
      try {
        const result = await window.mcode.permissions.respond(sessionId, requestId, decision);
        set((s) => ({ sending: without(s.sending, requestId), bySession: removeRequest(s.bySession, sessionId, requestId) }));
        if (result === 'not-pending') showNotice(sessionId, ANSWERED_ELSEWHERE_NOTICE);
        return result;
      } catch {
        set((s) => ({ sending: without(s.sending, requestId) }));
        showNotice(sessionId, SEND_FAILED_NOTICE);
        return null;
      }
    },
  };
});

/** Pending requests of one session, oldest first (stable empty array when none). */
export function usePendingPermissions(sessionId: string): readonly PendingPermission[] {
  return usePermissionStore((s) => s.bySession[sessionId] ?? EMPTY);
}
