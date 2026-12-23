import type { StatusGlyphKind } from '../../utils/status-colors';
import { STATUS_GLYPH_COLORS } from '../../utils/status-colors';

interface StatusGlyphProps {
  kind: StatusGlyphKind;
  /** Rendered size in px (the 12-unit viewBox scales to it). */
  size?: number;
  className?: string;
  /** Working / starting glyphs spin unless this is false (e.g. an empty column header). */
  spin?: boolean;
}

// Working / starting spin; the global reduced-motion rule in global.css also
// clamps animations, motion-reduce:animate-none makes the intent explicit.
const SPIN = 'animate-spin motion-reduce:animate-none';

/**
 * Decorative status shape (aria-hidden). Each state has its own silhouette so
 * it reads without colour: ring + dot = needs you, arc = working, dashed arc
 * = starting, check = ready, clock = scheduled, hollow circle = ended / detached. Wrap it in an
 * element that carries the accessible name (StatusBadge, column headers).
 */
function StatusGlyph({ kind, size = 12, className = '', spin = true }: StatusGlyphProps): React.JSX.Element {
  const spinning = spin && (kind === 'working' || kind === 'starting');
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${STATUS_GLYPH_COLORS[kind]} ${spinning ? SPIN : ''} ${
        kind === 'starting' ? '[animation-duration:2s]' : ''
      } ${className}`}
    >
      {kind === 'attention' && (
        <>
          <circle cx="6" cy="6" r="5" strokeWidth="1.5" />
          <circle cx="6" cy="6" r="2.5" fill="currentColor" stroke="none" />
        </>
      )}
      {kind === 'working' && (
        <>
          <circle cx="6" cy="6" r="5" strokeWidth="1.5" opacity="0.25" />
          <path d="M6 1a5 5 0 1 1-5 5" strokeWidth="1.75" />
        </>
      )}
      {kind === 'starting' && (
        <circle cx="6" cy="6" r="5" strokeWidth="1.5" strokeDasharray="2.2 2.2" />
      )}
      {kind === 'ready' && <path d="m2 6.5 2.5 2.5L10 3.5" strokeWidth="1.75" />}
      {kind === 'scheduled' && (
        <>
          <circle cx="6" cy="6" r="5" strokeWidth="1.5" />
          <path d="M6 3.2V6l2 1.3" strokeWidth="1.5" />
        </>
      )}
      {(kind === 'ended' || kind === 'detached') && (
        <circle cx="6" cy="6" r="4.5" strokeWidth="1.5" />
      )}
    </svg>
  );
}

export default StatusGlyph;
