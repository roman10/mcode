import { commitDiffFromTileId, diffPathFromTileId, gitReviewFromTileId } from '../../utils/tile-id';
import CommitDiffViewerTile from './CommitDiffViewerTile';
import DiffViewerTile from './DiffViewerTile';

export default function DiffTileContent({ tileId }: { tileId: string }): React.JSX.Element | null {
  const review = gitReviewFromTileId(tileId);
  if (review) {
    if ('commitHash' in review) {
      return <CommitDiffViewerTile tileId={tileId} {...review} />;
    }
    return <DiffViewerTile tileId={tileId} {...review} />;
  }

  const commit = commitDiffFromTileId(tileId);
  if (commit) return <CommitDiffViewerTile tileId={tileId} {...commit} />;

  const path = diffPathFromTileId(tileId);
  return path ? <DiffViewerTile tileId={tileId} absolutePath={path} /> : null;
}
