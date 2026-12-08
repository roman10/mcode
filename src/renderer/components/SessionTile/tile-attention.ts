import type { SessionAttentionLevel, SessionInfo, SessionStatus } from '@shared/types';

/**
 * How loudly a tile asks for the user:
 *   action — "needs you": action-level attention or status `waiting`
 *            (tinted header + border, reason banner)
 *   info   — finished a turn / notification: a faint border only
 *   none   — nothing to act on
 */
export type TileAttentionTone = SessionAttentionLevel;

export interface TileAttention {
  needsYou: boolean;
  tone: TileAttentionTone;
  /** Reason shown in the banner (attentionReason, or a generic fallback). */
  reason: string | null;
  /** Full banner text, e.g. "Needs you — Permission: Bash"; null when not needed. */
  bannerText: string | null;
}

export const NEEDS_YOU_FALLBACK_REASON = 'Waiting for your input';

type AttentionFields = Pick<SessionInfo, 'status' | 'attentionLevel' | 'attentionReason'>;

export function getTileAttention(session: AttentionFields | undefined): TileAttention {
  const status: SessionStatus = session?.status ?? 'ended';
  const level = session?.attentionLevel ?? 'none';
  if (status === 'ended') return { needsYou: false, tone: 'none', reason: null, bannerText: null };

  const needsYou = level === 'action' || status === 'waiting';
  if (!needsYou) {
    return { needsYou: false, tone: level === 'info' ? 'info' : 'none', reason: null, bannerText: null };
  }
  const reason = session?.attentionReason?.trim() || NEEDS_YOU_FALLBACK_REASON;
  return { needsYou: true, tone: 'action', reason, bannerText: `Needs you — ${reason}` };
}

/**
 * Tile frame: the ring is drawn by an absolutely positioned ::after overlay
 * (pointer-events-none) so it sits inset — the mosaic window body clips
 * anything outside — and never changes the terminal's size, whatever the
 * state. `isolate` keeps the overlay's z-index local to the tile.
 */
const FRAME_BASE =
  'group/tile relative isolate flex flex-col h-full w-full bg-bg-terminal outline-none ' +
  'after:pointer-events-none after:absolute after:inset-0 after:z-20 after:border after:transition-colors';

export function tileFrameClasses(isFocused: boolean, tone: TileAttentionTone): string {
  // Focus wins the ring colour (it says where keystrokes go); needs-you still
  // shows through the tinted header and the banner.
  if (isFocused) return `${FRAME_BASE} after:border-accent after:ring-2 after:ring-inset after:ring-accent/20`;
  if (tone === 'action') return `${FRAME_BASE} after:border-status-attention/60`;
  if (tone === 'info') return `${FRAME_BASE} after:border-status-attention/25`;
  return `${FRAME_BASE} after:border-transparent`;
}

/** Header surface: attention tint > raised (focused) > panel (calm). */
export function tileHeaderSurface(isFocused: boolean, needsYou: boolean): string {
  if (needsYou) return 'bg-status-attention/10';
  return isFocused ? 'bg-bg-elevated' : 'bg-bg-secondary';
}
