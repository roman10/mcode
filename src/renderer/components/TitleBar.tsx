import * as RadixTooltip from '@radix-ui/react-tooltip';
import { Plus, Search, SquareTerminal } from 'lucide-react';
import { useDialogStore } from '../stores/dialog-store';
import { useLatestSessionCwd, useSessionStore } from '../stores/session-store';
import { useLayoutStore } from '../stores/layout-store';
import { useTerminalPanelStore } from '../stores/terminal-panel-store';
import { executeAppCommand } from '../utils/app-commands';
import { formatKeys } from '../utils/format-shortcut';
import { basename } from '../utils/path-utils';
import Tooltip from './shared/Tooltip';

type ViewMode = 'tiles' | 'kanban';

/**
 * Left padding that clears the macOS traffic lights. The window uses
 * `titleBarStyle: 'hiddenInset'` (src/main/index.ts), whose default buttons sit
 * at x=12 and end near x=68; 84px leaves a 16px gap.
 */
const MAC_TRAFFIC_LIGHT_PADDING = 'pl-[84px]';

const VIEW_OPTIONS: { mode: ViewMode; label: string }[] = [
  { mode: 'kanban', label: 'Board' },
  { mode: 'tiles', label: 'Tiles' },
];

function ViewSwitch(): React.JSX.Element {
  const viewMode = useLayoutStore((s) => s.viewMode);
  return (
    <div
      role="group"
      aria-label="View mode"
      data-testid="view-switch"
      className="[-webkit-app-region:no-drag] flex items-center p-0.5 rounded-md bg-bg-secondary border border-border-subtle"
    >
      {VIEW_OPTIONS.map(({ mode, label }) => {
        const active = viewMode === mode;
        return (
          <Tooltip
            key={mode}
            content={`${label} view (toggle: ${formatKeys('Shift+L', true)})`}
            side="bottom"
          >
            <button
              type="button"
              aria-pressed={active}
              data-testid={`view-switch-${mode === 'kanban' ? 'board' : 'tiles'}`}
              onClick={() => executeAppCommand({ command: 'set-view-mode', mode })}
              className={`h-[20px] px-2.5 rounded text-caption font-medium cursor-pointer transition-colors
                          focus-visible:outline-2 focus-visible:outline-border-focus
                          ${active
                            ? 'bg-bg-elevated text-text-primary shadow-sm'
                            : 'text-text-secondary hover:text-text-primary'}`}
            >
              {label}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/**
 * `minimal` hides the app controls (view switch, New session, terminal toggle).
 * Used on the loading/error screens, where the app is not initialised yet.
 */
function TitleBar({ minimal = false }: { minimal?: boolean }): React.JSX.Element {
  const openQuickOpen = useDialogStore((s) => s.openQuickOpen);
  const selectedCwd = useSessionStore((s) =>
    s.selectedSessionId ? s.sessions[s.selectedSessionId]?.cwd ?? null : null,
  );
  const latestSessionCwd = useLatestSessionCwd();
  const projectLabel = basename(selectedCwd ?? latestSessionCwd ?? '');
  const panelOpen = useTerminalPanelStore(
    (s) => s.panelVisible && Object.keys(s.terminals).length > 0,
  );

  const isMac = window.mcode.app.getPlatform() === 'darwin';

  return (
    <div className="relative h-[38px] shrink-0 [-webkit-app-region:drag] flex items-center">
      {/* TitleBar also renders on the loading/error screens, outside the app-level
          tooltip provider, so it carries its own. */}
      <RadixTooltip.Provider delayDuration={200}>
        <div className={`flex-1 min-w-0 flex items-center ${isMac ? MAC_TRAFFIC_LIGHT_PADDING : 'pl-3'}`}>
          {!minimal && <ViewSwitch />}
        </div>
        <button
          type="button"
          onClick={() => openQuickOpen('files')}
          className="[-webkit-app-region:no-drag] flex items-center gap-2.5
                     w-[350px] max-w-[40vw] h-[26px] px-3 rounded-md
                     bg-bg-secondary/50 border border-border-subtle
                     text-text-muted text-xs
                     hover:bg-bg-secondary/80 hover:border-border-default
                     focus-visible:outline-2 focus-visible:outline-border-focus
                     transition-colors cursor-pointer select-none"
          aria-label="Search files and commands"
          data-testid="titlebar-search"
        >
          <Search size={13} strokeWidth={1.75} className="shrink-0" />
          <span className="flex-1 text-left truncate">Search files and commands</span>
          {projectLabel && (
            <span className="max-w-[35%] truncate text-text-muted" data-testid="titlebar-project">
              {projectLabel}
            </span>
          )}
          <kbd className="text-xs text-text-muted shrink-0">{formatKeys('P', true)}</kbd>
        </button>
        <div className="flex-1 min-w-0 flex items-center justify-end gap-1 pr-3">
          {!minimal && (
            <>
              <Tooltip content={`Terminal Panel (${formatKeys('Ctrl+`', false)})`} side="bottom">
                <button
                  type="button"
                  onClick={() => executeAppCommand({ command: 'toggle-terminal-panel' })}
                  className={`[-webkit-app-region:no-drag] flex items-center justify-center
                              w-[26px] h-[26px] rounded-md
                              transition-colors cursor-pointer
                              focus-visible:outline-2 focus-visible:outline-border-focus
                              hover:bg-bg-secondary/80 hover:text-text-primary
                              ${panelOpen ? 'bg-bg-secondary/80 text-text-primary' : 'text-text-muted'}`}
                  aria-label="Toggle terminal panel"
                  aria-pressed={panelOpen}
                >
                  <SquareTerminal size={15} strokeWidth={1.75} />
                </button>
              </Tooltip>
              <Tooltip content={`New session (${formatKeys('N', true)})`} side="bottom">
                <button
                  type="button"
                  onClick={() => executeAppCommand({ command: 'new-session' })}
                  data-testid="titlebar-new-session"
                  aria-label="New session"
                  className="[-webkit-app-region:no-drag] flex items-center gap-1.5 h-[26px] px-2.5 rounded-md
                             bg-accent text-text-inverse text-caption font-medium cursor-pointer
                             hover:opacity-90 transition-opacity
                             focus-visible:outline-2 focus-visible:outline-border-focus"
                >
                  <Plus size={13} strokeWidth={2} />
                  <span>New session</span>
                  <kbd className="text-2xs opacity-80">{formatKeys('N', true)}</kbd>
                </button>
              </Tooltip>
            </>
          )}
        </div>
      </RadixTooltip.Provider>
    </div>
  );
}

export default TitleBar;
