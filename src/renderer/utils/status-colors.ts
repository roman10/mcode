import type { SessionAttentionLevel, SessionStatus } from '@shared/types';

/**
 * Single source of truth for session status colour. One hue per status;
 * the dot, text and Kanban column accent classes all derive from it.
 * Class strings are literal so Tailwind's source scan finds them.
 */
export const STATUS_COLORS: Record<SessionStatus, { dot: string; text: string; borderTop: string }> = {
  starting: { dot: 'bg-amber-400', text: 'text-amber-400', borderTop: 'border-t-amber-400' },
  active: { dot: 'bg-green-400', text: 'text-green-400', borderTop: 'border-t-green-400' },
  idle: { dot: 'bg-blue-400', text: 'text-blue-400', borderTop: 'border-t-blue-400' },
  waiting: { dot: 'bg-red-400', text: 'text-red-400', borderTop: 'border-t-red-400' },
  detached: { dot: 'bg-neutral-400', text: 'text-neutral-400', borderTop: 'border-t-neutral-400' },
  ended: { dot: 'bg-neutral-500', text: 'text-neutral-500', borderTop: 'border-t-neutral-500' },
};

/** Left border marking a session card that needs the user's attention. */
export const ATTENTION_BORDER_CLASSES: Record<SessionAttentionLevel, string> = {
  action: 'border-l-2 border-l-red-400',
  info: 'border-l-2 border-l-amber-400',
  none: '',
};
