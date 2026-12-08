import { getLeaves } from 'react-mosaic-component';
import type { MosaicNode } from 'react-mosaic-component';
import type { GitDiffComparison } from '@shared/types';

export const FILE_TILE_PREFIX = 'file:';
export const DIFF_TILE_PREFIX = 'diff:';
export const COMMIT_DIFF_TILE_PREFIX = 'commit-diff:';
export const GIT_REVIEW_TILE_PREFIX = 'git-review:';

export type GitReviewTarget = { repoRoot: string } & (
  | { comparison: GitDiffComparison; oldPath?: string }
  | { commitHash: string }
);

export function gitReviewTileId(absolutePath: string, target: GitReviewTarget): string {
  return GIT_REVIEW_TILE_PREFIX + encodeURIComponent(JSON.stringify({ absolutePath, ...target }));
}

export function gitReviewFromTileId(tile: string): ({ absolutePath: string } & GitReviewTarget) | null {
  if (!tile.startsWith(GIT_REVIEW_TILE_PREFIX)) return null;
  try {
    const target = JSON.parse(decodeURIComponent(tile.slice(GIT_REVIEW_TILE_PREFIX.length)));
    if (
      typeof target?.absolutePath === 'string' &&
      typeof target.repoRoot === 'string' &&
      (typeof target.commitHash === 'string' || target.comparison === 'staged' || target.comparison === 'unstaged')
    ) {
      return target;
    }
  } catch {
    // Ignore malformed saved tile IDs.
  }
  return null;
}

export function isDiffTileId(tile: string): boolean {
  return [DIFF_TILE_PREFIX, COMMIT_DIFF_TILE_PREFIX, GIT_REVIEW_TILE_PREFIX].some((prefix) => tile.startsWith(prefix));
}


export function filePathFromTileId(tile: string): string | null {
  if (tile.startsWith(FILE_TILE_PREFIX)) {
    return tile.slice(FILE_TILE_PREFIX.length);
  }
  return null;
}

export function diffPathFromTileId(tile: string): string | null {
  if (tile.startsWith(DIFF_TILE_PREFIX)) {
    return tile.slice(DIFF_TILE_PREFIX.length);
  }
  return null;
}

/** Parse a commit-diff tile ID: "commit-diff:<hash>:<absolutePath>" */
export function commitDiffFromTileId(tile: string): { commitHash: string; absolutePath: string } | null {
  if (!tile.startsWith(COMMIT_DIFF_TILE_PREFIX)) return null;
  const rest = tile.slice(COMMIT_DIFF_TILE_PREFIX.length);
  const colonIdx = rest.indexOf(':');
  if (colonIdx < 0) return null;
  return {
    commitHash: rest.slice(0, colonIdx),
    absolutePath: rest.slice(colonIdx + 1),
  };
}

export function sessionIdFromTileId(tile: string): string | null {
  if (tile.startsWith('session:')) {
    return tile.slice('session:'.length);
  }
  return null;
}

/** Stable-ordered union of every tile that exists in either tree: background
 *  (`mosaicTree`) leaves in `getLeaves` order first, then any leaf that lives
 *  only in the maximize overlay (`maximizedTree`) appended in its `getLeaves`
 *  order. Drives the single flat tile mount in MosaicLayout — a leaf present
 *  only in `maximizedTree` mid-transition still gets a mounted TileFactory so
 *  it can portal into its overlay slot. `(null, null)` → `[]`. */
export function unionTileIds(
  mosaicTree: MosaicNode<string> | null,
  maximizedTree: MosaicNode<string> | null,
): string[] {
  const result = mosaicTree ? getLeaves(mosaicTree) : [];
  if (!maximizedTree) return result;
  const seen = new Set(result);
  const out = [...result];
  for (const id of getLeaves(maximizedTree)) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}
