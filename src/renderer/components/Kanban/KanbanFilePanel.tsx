import { useCallback } from 'react';
import { X } from 'lucide-react';
import { useLayoutStore } from '../../stores/layout-store';
import FileViewerTile from '../FileViewer/FileViewerTile';
import DiffTileContent from '../DiffViewer/DiffTileContent';
import { commitDiffFromTileId, diffPathFromTileId, gitReviewFromTileId, isDiffTileId } from '../../utils/tile-id';

const isMac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac');

function KanbanFilePanel(): React.JSX.Element {
  const kanbanOpenFiles = useLayoutStore((s) => s.kanbanOpenFiles);
  const kanbanActiveFile = useLayoutStore((s) => s.kanbanActiveFile);
  const closeKanbanFile = useLayoutStore((s) => s.closeKanbanFile);
  const setKanbanActiveFile = useLayoutStore((s) => s.setKanbanActiveFile);
  const clearKanbanFiles = useLayoutStore((s) => s.clearKanbanFiles);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (mod && e.key === 'w' && kanbanActiveFile) {
        e.preventDefault();
        e.stopPropagation();
        closeKanbanFile(kanbanActiveFile);
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        clearKanbanFiles();
      }
    },
    [kanbanActiveFile, closeKanbanFile, clearKanbanFiles],
  );

  const filenameFromPath = (path: string): string => {
    const lastSlash = path.lastIndexOf('/');
    return lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
  };

  return (
    <div
      className="flex flex-col h-full w-full outline-none"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
    >
      {/* Tab strip */}
      <div className="flex items-center h-8 bg-bg-secondary border-b border-border-default shrink-0 overflow-x-auto [-webkit-app-region:no-drag]">
        {kanbanOpenFiles.map((filePath) => {
          const isActive = filePath === kanbanActiveFile;
          const review = gitReviewFromTileId(filePath);
          const commit = commitDiffFromTileId(filePath);
          const path = review?.absolutePath ?? commit?.absolutePath ?? diffPathFromTileId(filePath) ?? filePath;
          const suffix = review
            ? 'commitHash' in review ? review.commitHash.slice(0, 7) : review.comparison === 'staged' ? 'Staged' : 'Unstaged'
            : commit?.commitHash.slice(0, 7) ?? (isDiffTileId(filePath) ? 'Diff' : null);
          const filename = filenameFromPath(path);
          const label = suffix ? `${filename} · ${suffix}` : filename;
          return (
            <div
              key={filePath}
              className={`flex items-center gap-1 h-full px-2 text-xs border-r border-border-default shrink-0 transition-colors ${
                isActive
                  ? 'bg-bg-primary text-text-primary'
                  : 'bg-bg-secondary text-text-muted hover:text-text-primary hover:bg-bg-tertiary'
              }`}
            >
              <button
                type="button"
                className="flex h-full min-w-0 items-center gap-1 px-1"
                onClick={() => setKanbanActiveFile(filePath)}
                title={path}
                aria-label={label}
                aria-pressed={isActive}
              >
                <span className="truncate max-w-[160px]">{filename}</span>
                {suffix && <span className="shrink-0">· {suffix}</span>}
              </button>
              <button
                type="button"
                className="text-text-muted hover:text-text-primary rounded p-0.5 hover:bg-bg-tertiary"
                aria-label={`Close ${label}`}
                onClick={() => closeKanbanFile(filePath)}
              >
                <X size={12} strokeWidth={1.5} />
              </button>
            </div>
          );
        })}
      </div>

      {/* File content */}
      <div className="flex-1 min-h-0">
        {kanbanActiveFile && (
          isDiffTileId(kanbanActiveFile)
            ? <DiffTileContent key={kanbanActiveFile} tileId={kanbanActiveFile} />
            : <FileViewerTile key={kanbanActiveFile} absolutePath={kanbanActiveFile} />
        )}
      </div>
    </div>
  );
}

export default KanbanFilePanel;
