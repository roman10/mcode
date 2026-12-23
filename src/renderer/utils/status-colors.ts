import type { SessionAttentionLevel, SessionStatus } from '@shared/types';

/**
 * Single source of truth for session status colour. One hue per status;
 * the dot, text and Kanban column accent classes all derive from it.
 * Colours come from the `status-*` tokens in styles/global.css:
 *   waiting  → attention (amber, "needs you")
 *   active   → working (blue); starting → a lighter working blue
 *   idle     → ready (green)
 *   detached / ended → neutral greys
 * A parked session (`schedule` set) is not a status: see SCHEDULED_COLORS.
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

/** Hue of a session parked until a time (purple). */
export const SCHEDULED_COLORS = {
  text: 'text-status-scheduled',
  borderTop: 'border-t-status-scheduled',
} as const;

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

/**
 * Whole-card tint for a Kanban card that needs attention: action-level gets an
 * amber border and a faint amber wash so the column reads at a glance;
 * info-level only a faint amber border.
 */
export const ATTENTION_CARD_CLASSES: Record<SessionAttentionLevel, string> = {
  // Elevated card surface with a 6% amber wash (a plain /5 tint would sit on
  // the darker board ground instead of the card surface).
  action: 'border-status-attention/45 bg-[color-mix(in_oklab,var(--color-status-attention)_6%,var(--color-bg-elevated))]',
  info: 'border-status-attention/25',
  none: '',
};

/**
 * Shape of the status indicator, so state reads without colour:
 *   attention        ring with a filled centre (waiting / action attention)
 *   working/starting spinning arc (starting is the dashed variant)
 *   ready            check
 *   scheduled        clock face (parked until a time)
 *   detached / ended hollow circle
 */
export type StatusGlyphKind = 'attention' | 'working' | 'starting' | 'ready' | 'scheduled' | 'detached' | 'ended';

/** Same precedence as the Kanban columns: attention (action or waiting), then working, then scheduled. */
export function getStatusGlyph(
  status: SessionStatus,
  attentionLevel: SessionAttentionLevel,
  scheduled = false,
): StatusGlyphKind {
  if (attentionLevel === 'action') return 'attention';
  if (scheduled && (status === 'idle' || status === 'detached' || status === 'ended')) return 'scheduled';
  switch (status) {
    case 'waiting': return 'attention';
    case 'starting': return 'starting';
    case 'active': return 'working';
    case 'idle': return 'ready';
    case 'detached': return 'detached';
    case 'ended': return 'ended';
  }
}

/** Glyph colour (SVGs draw with currentColor). */
export const STATUS_GLYPH_COLORS: Record<StatusGlyphKind, string> = {
  attention: STATUS_COLORS.waiting.text,
  working: STATUS_COLORS.active.text,
  starting: STATUS_COLORS.starting.text,
  ready: STATUS_COLORS.idle.text,
  scheduled: SCHEDULED_COLORS.text,
  detached: STATUS_COLORS.detached.text,
  ended: STATUS_COLORS.ended.text,
};

/** Bottom inset glow on a tile toolbar whose session has action-level attention. */
export const ACTION_ATTENTION_GLOW =
  'shadow-[inset_0_-1px_0_0_color-mix(in_oklab,var(--color-status-attention)_50%,transparent)]';
