import type { SessionAttentionLevel, SessionStatus } from '@shared/types';

/**
 * Single source of truth for session status colour. One hue per status;
 * the dot, text and Kanban column accent classes all derive from it.
 * Colours come from the `status-*` tokens in styles/global.css:
 *   waiting  → attention (amber, "needs you")
 *   active   → working (blue); starting → a lighter working blue
 *   idle     → ready (green)
 *   detached / ended → neutral greys
 * Red (`danger`) is reserved for errors and destructive actions and is never
 * a status colour. Class strings are literal so Tailwind's source scan finds them.
 */
export const STATUS_COLORS: Record<SessionStatus, { dot: string; text: string; borderTop: string }> = {
  starting: { dot: 'bg-status-starting', text: 'text-status-starting', borderTop: 'border-t-status-starting' },
  active: { dot: 'bg-status-working', text: 'text-status-working', borderTop: 'border-t-status-working' },
  idle: { dot: 'bg-status-ready', text: 'text-status-ready', borderTop: 'border-t-status-ready' },
  waiting: { dot: 'bg-status-attention', text: 'text-status-attention', borderTop: 'border-t-status-attention' },
  detached: { dot: 'bg-status-detached', text: 'text-status-detached', borderTop: 'border-t-status-detached' },
  ended: { dot: 'bg-status-ended', text: 'text-status-ended', borderTop: 'border-t-status-ended' },
};

/**
 * Left border marking a session card that needs the user's attention.
 * Action-level is full-strength attention amber; info-level is the same hue
 * dimmed, so it reads as "same family, lower priority".
 */
export const ATTENTION_BORDER_CLASSES: Record<SessionAttentionLevel, string> = {
  action: 'border-l-2 border-l-status-attention',
  info: 'border-l-2 border-l-status-attention/40',
  none: '',
};

/** Ring drawn around the status dot (StatusBadge). Action-level also pulses. */
export const ATTENTION_RING_CLASSES: Record<SessionAttentionLevel, string> = {
  action: 'ring-2 ring-status-attention/80 animate-pulse',
  info: 'ring-2 ring-status-attention/40',
  none: '',
};

/** Bottom inset glow on a tile toolbar whose session has action-level attention. */
export const ACTION_ATTENTION_GLOW =
  'shadow-[inset_0_-1px_0_0_color-mix(in_oklab,var(--color-status-attention)_50%,transparent)]';
