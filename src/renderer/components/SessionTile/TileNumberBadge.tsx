import { useTileNumber } from '../../hooks/useTileNumber';

/** The tile's Cmd+1-9 number. Its own component so a renumbering does not re-render the header. */
function TileNumberBadge({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const number = useTileNumber(sessionId);
  if (number === null) return null;
  return (
    <span
      data-testid="tile-number"
      title={`Focus this tile (⌘${number})`}
      className="shrink-0 rounded border border-border-default px-1 text-2xs text-text-muted tabular-nums"
    >
      {number}
    </span>
  );
}

export default TileNumberBadge;
