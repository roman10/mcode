import { describe, expect, it } from 'vitest';
import { canOfferQuickReply } from '../../../../src/renderer/utils/quick-reply';
import { USER_CHOICE_MENU_REASON } from '../../../../src/shared/constants';
import { makeSession } from '../../test-factories';

const finished = { status: 'idle', attentionLevel: 'action', attentionReason: 'Finished — awaiting input' } as const;

describe('canOfferQuickReply', () => {
  it('offers the box to a live Claude session that finished its turn', () => {
    expect(canOfferQuickReply(makeSession(finished), false)).toBe(true);
  });

  it.each(['codex', 'copilot', 'agy'] as const)('offers it for %s sessions the task queue supports', (sessionType) => {
    const session = makeSession({ ...finished, sessionType, attentionReason: 'Agent finished — awaiting input' });
    expect(canOfferQuickReply(session, false)).toBe(true);
  });

  it('is not offered while the agent is working', () => {
    expect(canOfferQuickReply(makeSession({ status: 'active' }), false)).toBe(false);
  });

  it('is not offered without action-level attention', () => {
    expect(canOfferQuickReply(makeSession({ ...finished, attentionLevel: 'info' }), false)).toBe(false);
    expect(canOfferQuickReply(makeSession({ ...finished, attentionLevel: 'none' }), false)).toBe(false);
  });

  it('is not offered for ended or detached sessions', () => {
    expect(canOfferQuickReply(makeSession({ ...finished, status: 'ended' }), false)).toBe(false);
    expect(canOfferQuickReply(makeSession({ ...finished, status: 'detached' }), false)).toBe(false);
  });

  it('is not offered for sessions that cannot queue tasks', () => {
    expect(canOfferQuickReply(makeSession({ ...finished, hookMode: 'fallback' }), false)).toBe(false);
    expect(canOfferQuickReply(makeSession({ ...finished, sessionType: 'terminal' }), false)).toBe(false);
  });

  it('is not offered while a permission request is pending', () => {
    expect(canOfferQuickReply(makeSession(finished), true)).toBe(false);
  });

  it('is not offered at a user-choice menu (plan review, question)', () => {
    const menu = makeSession({ status: 'waiting', attentionLevel: 'action', attentionReason: USER_CHOICE_MENU_REASON });
    expect(canOfferQuickReply(menu, false)).toBe(false);
    expect(canOfferQuickReply(makeSession({ ...finished, attentionReason: USER_CHOICE_MENU_REASON }), false)).toBe(false);
  });

  it('is not offered for a waiting session showing a permission reason', () => {
    const waiting = makeSession({ status: 'waiting', attentionLevel: 'action', attentionReason: 'Permission: Bash' });
    expect(canOfferQuickReply(waiting, false)).toBe(false);
  });

  it('is false for a missing session', () => {
    expect(canOfferQuickReply(undefined, false)).toBe(false);
  });
});
