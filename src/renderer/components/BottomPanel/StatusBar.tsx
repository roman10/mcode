import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useSessionStore } from '../../stores/session-store';
import { useLayoutStore } from '../../stores/layout-store';
import { getKanbanColumn, isKanbanSession } from '../Kanban/kanban-utils';
import { executeAppCommand } from '../../utils/app-commands';
import { useTerminalPanelStore } from '../../stores/terminal-panel-store';
import { useUpdateStore } from '../../stores/update-store';
import type { UpdatePhase } from '../../stores/update-store';
import Tooltip from '../shared/Tooltip';
import { useTaskStore } from '../../stores/task-store';
import FailedTasksDialog from './FailedTasksDialog';
import { formatKeys } from '../../utils/format-shortcut';

/** Inline SVG: downward arrow into tray (download icon) */
function DownloadIcon(): React.JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M6 1.5v7" />
      <path d="M3 6l3 3 3-3" />
      <path d="M1.5 10.5h9" />
    </svg>
  );
}

/** Inline SVG: circular arrow (restart icon) */
function RestartIcon(): React.JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M1.5 2v3h3" />
      <path d="M1.88 7.5a4.5 4.5 0 1 0 .87-4.5L1.5 5" />
    </svg>
  );
}

/** Inline SVG: external link icon */
function ExternalLinkIcon(): React.JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M4.5 1.5H2a.5.5 0 0 0-.5.5v8a.5.5 0 0 0 .5.5h8a.5.5 0 0 0 .5-.5V7.5" />
      <path d="M7 1.5h3.5V5" />
      <path d="M5 7L10.5 1.5" />
    </svg>
  );
}

function DismissButton({ onDismiss }: { onDismiss: () => void }): React.JSX.Element {
  return (
    <Tooltip content="Dismiss" side="top">
      <span
        role="button"
        tabIndex={0}
        className="shrink-0 ml-0.5 text-text-muted hover:text-text-primary"
        onClick={(e) => {
          e.stopPropagation();
          onDismiss();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.stopPropagation();
            onDismiss();
          }
        }}
      >
        ×
      </span>
    </Tooltip>
  );
}

function UpdatePill({
  phase,
  version,
  percent,
  onDismiss,
}: {
  phase: Exclude<UpdatePhase, 'idle'>;
  version: string;
  percent: number;
  onDismiss: () => void;
}): React.JSX.Element {
  switch (phase) {
    case 'available':
      return (
        <button
          type="button"
          className="flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-mono transition-colors cursor-pointer shrink-0 text-accent hover:bg-accent/20 ml-auto animate-pulse-once"
          onClick={() => window.mcode.app.downloadUpdate()}
        >
          <span>v{version} available</span>
          <DownloadIcon />
          <DismissButton onDismiss={onDismiss} />
        </button>
      );

    case 'downloading':
      return (
        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-mono shrink-0 text-text-secondary ml-auto">
          <span>Downloading {percent}%</span>
        </div>
      );

    case 'ready':
      return (
        <button
          type="button"
          className="flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-mono transition-colors cursor-pointer shrink-0 bg-accent/20 text-accent hover:bg-accent/30 ml-auto"
          onClick={() => window.mcode.app.installUpdate()}
        >
          <span>Restart to update</span>
          <RestartIcon />
        </button>
      );

    case 'error':
      return (
        <button
          type="button"
          className="flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-mono transition-colors cursor-pointer shrink-0 text-text-secondary hover:bg-bg-primary/50 ml-auto"
          onClick={() => window.mcode.app.openUpdatePage()}
        >
          <span>Update failed</span>
          <ExternalLinkIcon />
          <DismissButton onDismiss={onDismiss} />
        </button>
      );
  }
}

export interface FleetCounts {
  needsYou: number;
  working: number;
  ready: number;
  scheduled: number;
}

/** Fleet counts using the same grouping (and terminal setting) as the Kanban board. */
export function useFleetCounts(): FleetCounts {
  const showTerminals = useLayoutStore((s) => s.kanbanShowTerminals);
  // Selecting a primitive tuple with useShallow: the bar only re-renders when a count changes.
  const [needsYou, working, ready, scheduled] = useSessionStore(
    useShallow((s) => {
      let n = 0;
      let w = 0;
      let r = 0;
      let sch = 0;
      for (const session of Object.values(s.sessions)) {
        if (!isKanbanSession(session, showTerminals)) continue;
        const col = getKanbanColumn(session);
        if (col === 'needs-attention') n++;
        else if (col === 'working') w++;
        else if (col === 'ready') r++;
        else if (col === 'scheduled') sch++;
      }
      return [n, w, r, sch];
    }),
  );
  return { needsYou, working, ready, scheduled };
}

function FleetSummary(): React.JSX.Element {
  const { needsYou, working, ready, scheduled } = useFleetCounts();
  const group = (count: number, label: string, tone: string, testId: string): React.JSX.Element => (
    <span
      data-testid={testId}
      data-count={count}
      className={`whitespace-nowrap ${count > 0 ? tone : 'text-text-muted'}`}
    >
      <span className="font-medium tabular-nums">{count}</span> {label}
    </span>
  );
  const sep = <span aria-hidden="true" className="text-text-muted">·</span>;
  return (
    <div className="flex items-center gap-1.5 shrink-0" data-testid="fleet-summary" aria-label="Session fleet summary" role="group">
      <button
        type="button"
        onClick={() => executeAppCommand({ command: 'set-view-mode', mode: 'kanban' })}
        title="Show the Board"
        className="rounded px-1 cursor-pointer hover:bg-bg-primary/50 focus-visible:outline-2 focus-visible:outline-border-focus"
      >
        {group(needsYou, 'need you', 'text-status-attention', 'fleet-needs-you')}
      </button>
      {sep}
      {group(working, 'working', 'text-status-working', 'fleet-working')}
      {sep}
      {group(ready, 'ready', 'text-status-ready', 'fleet-ready')}
      {scheduled > 0 && (
        <>
          {sep}
          {group(scheduled, 'scheduled', 'text-status-scheduled', 'fleet-scheduled')}
        </>
      )}
    </div>
  );
}

export default function StatusBar(): React.JSX.Element {
  const terminals = useTerminalPanelStore((s) => s.terminals);
  const panelVisible = useTerminalPanelStore((s) => s.panelVisible);
  const setPanelVisible = useTerminalPanelStore((s) => s.setPanelVisible);

  const phase = useUpdateStore((s) => s.phase);
  const version = useUpdateStore((s) => s.version);
  const percent = useUpdateStore((s) => s.percent);
  const dismissedVersion = useUpdateStore((s) => s.dismissedVersion);
  const dismissVersion = useUpdateStore((s) => s.dismissVersion);

  const showUpdate =
    phase !== 'idle' &&
    version != null &&
    !(
      (phase === 'available' || phase === 'error') &&
      version === dismissedVersion
    );

  const terminalCount = Object.keys(terminals).length;
  const failedTaskCount = useTaskStore((s) => Object.values(s.tasks).filter((task) => task.status === 'failed').length);
  const [showFailedTasks, setShowFailedTasks] = useState(false);

  return (
    <div className="h-6 shrink-0 flex items-center gap-1 px-2 bg-bg-secondary border-t border-border-subtle text-xs overflow-x-auto" data-testid="status-bar">
      <FleetSummary />
      {terminalCount > 0 && !panelVisible && (
        <Tooltip content={`Toggle terminal panel (${formatKeys('Ctrl+`', false)})`} side="top">
          <button
            type="button"
            className="flex items-center gap-1 px-2 py-0.5 rounded text-xs text-text-secondary hover:text-text-primary hover:bg-bg-primary/50 cursor-pointer shrink-0"
            onClick={() => setPanelVisible(true)}
          >
            <span className="font-mono">&gt;_</span>
            <span>Terminal{terminalCount > 1 ? `s (${terminalCount})` : ''}</span>
          </button>
        </Tooltip>
      )}

      {failedTaskCount > 0 && (
        <button
          type="button"
          aria-haspopup="dialog"
          className="shrink-0 whitespace-nowrap rounded px-2 py-0.5 text-xs text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-border-focus"
          onClick={() => setShowFailedTasks(true)}
        >
          {failedTaskCount} failed {failedTaskCount === 1 ? 'task' : 'tasks'}
        </button>
      )}
      {showFailedTasks && <FailedTasksDialog open={showFailedTasks} onOpenChange={setShowFailedTasks} />}
      {showUpdate && (
        <UpdatePill
          phase={phase as Exclude<UpdatePhase, 'idle'>}
          version={version!}
          percent={percent}
          onDismiss={() => {
            if (version) dismissVersion(version);
          }}
        />
      )}
    </div>
  );
}
