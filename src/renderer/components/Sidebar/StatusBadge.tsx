import { useEffect, useRef } from 'react';
import type { SessionStatus, SessionAttentionLevel } from '@shared/types';
import { getStatusGlyph } from '../../utils/status-colors';
import type { StatusGlyphKind } from '../../utils/status-colors';
import StatusGlyph from './StatusGlyph';
import Tooltip from '../shared/Tooltip';

interface StatusBadgeProps {
  status: SessionStatus;
  attentionLevel: SessionAttentionLevel;
  attentionReason?: string | null;
  /** The session is parked until a time (`session.schedule` is set). */
  scheduled?: boolean;
  size?: 'sm' | 'md';
}

const STATUS_LABELS: Record<SessionStatus, string> = {
  starting: 'Starting',
  active: 'Working',
  idle: 'Ready',
  waiting: 'Waiting for you',
  detached: 'Detached',
  ended: 'Ended',
};

const GLYPH_SIZE = { sm: 12, md: 14 } as const;

/** One-shot emphasis when action-level attention arrives (replaces the old infinite pulse). */
const ARRIVAL_KEYFRAMES: Keyframe[] = [
  { transform: 'scale(1)' },
  { transform: 'scale(1.6)' },
  { transform: 'scale(1)' },
];
const ARRIVAL_MS = 600;

function buildStatusLabel(
  status: SessionStatus,
  attentionLevel: SessionAttentionLevel,
  attentionReason: string | null | undefined,
  glyph: StatusGlyphKind,
): string {
  let label = STATUS_LABELS[status];
  if (attentionLevel === 'action' && status !== 'waiting') label = 'Needs you';
  else if (glyph === 'scheduled') label = status === 'idle' ? 'Scheduled' : `Scheduled (${status})`;
  if (attentionReason && attentionLevel !== 'none') return `${label} — ${attentionReason}`;
  if (attentionLevel === 'info') return `${label} (info attention)`;
  return label;
}

function StatusBadge({
  status,
  attentionLevel,
  attentionReason,
  scheduled = false,
  size = 'sm',
}: StatusBadgeProps): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  const glyph = getStatusGlyph(status, attentionLevel, scheduled);
  const label = buildStatusLabel(status, attentionLevel, attentionReason, glyph);
  const isAction = attentionLevel === 'action';

  useEffect(() => {
    const el = ref.current;
    if (!isAction || !el || typeof el.animate !== 'function') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    el.animate(ARRIVAL_KEYFRAMES, { duration: ARRIVAL_MS, easing: 'ease-out', iterations: 1 });
  }, [isAction]);

  return (
    <Tooltip content={label} side="right">
      <span
        ref={ref}
        role="img"
        aria-label={label}
        data-status-glyph={glyph}
        className="inline-flex shrink-0 items-center justify-center"
      >
        <StatusGlyph kind={glyph} size={GLYPH_SIZE[size]} />
      </span>
    </Tooltip>
  );
}

export default StatusBadge;
