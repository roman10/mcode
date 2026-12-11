import { useCallback, useEffect, useRef, useState } from 'react';
import { useLayoutStore } from '../../stores/layout-store';
import TerminalTile from '../SessionTile/TerminalTile';
import KanbanFilePanel from './KanbanFilePanel';

function KanbanExpandedContent({ sessionId }: { sessionId: string | null }): React.JSX.Element {
  const kanbanOpenFiles = useLayoutStore((s) => s.kanbanOpenFiles);
  const kanbanSplitRatio = useLayoutStore((s) => s.kanbanSplitRatio);
  const setKanbanSplitRatio = useLayoutStore((s) => s.setKanbanSplitRatio);

  const containerRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    if (containerRef.current) setIsDragging(true);
  }, []);

  // Attach drag listeners while dragging so unmount mid-drag tears them down via cleanup.
  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (moveEvent: MouseEvent): void => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const ratio = Math.max(0.2, Math.min(0.8, (moveEvent.clientX - rect.left) / rect.width));
      setKanbanSplitRatio(ratio);
    };
    const handleMouseUp = (): void => setIsDragging(false);

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, setKanbanSplitRatio]);

  const hasFiles = kanbanOpenFiles.length > 0;

  // Only files, no terminal
  if (!sessionId && hasFiles) {
    return (
      <div className="h-full w-full min-h-0 overflow-hidden">
        <KanbanFilePanel />
      </div>
    );
  }

  // TerminalTile is keyed by session: it keeps per-session refs and state (last
  // status, resume form) that must not carry over when the expanded session changes.

  // Only terminal, no files
  if (sessionId && !hasFiles) {
    return (
      <div className="h-full w-full min-h-0 overflow-hidden">
        <TerminalTile key={sessionId} sessionId={sessionId} />
      </div>
    );
  }

  // Both: horizontal split
  if (sessionId && hasFiles) {
    const leftPercent = kanbanSplitRatio * 100;
    return (
      <div ref={containerRef} className="flex h-full w-full min-h-0 overflow-hidden">
        <div className="h-full min-w-0 overflow-hidden" style={{ width: `${leftPercent}%` }}>
          <TerminalTile key={sessionId} sessionId={sessionId} />
        </div>
        <div
          className="w-1 shrink-0 cursor-col-resize hover:bg-border-focus/50 transition-colors"
          onMouseDown={handleMouseDown}
        />
        <div className="h-full flex-1 min-w-0 overflow-hidden">
          <KanbanFilePanel />
        </div>
      </div>
    );
  }

  // Shouldn't reach here, but fallback
  return <></>;
}

export default KanbanExpandedContent;
