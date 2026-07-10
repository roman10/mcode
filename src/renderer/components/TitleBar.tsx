import * as RadixTooltip from '@radix-ui/react-tooltip';
import { Search, SquareTerminal } from 'lucide-react';
import { useDialogStore } from '../stores/dialog-store';
import { useLatestSessionCwd, useSessionStore } from '../stores/session-store';
import { useTerminalPanelStore } from '../stores/terminal-panel-store';
import { executeAppCommand } from '../utils/app-commands';
import { formatKeys } from '../utils/format-shortcut';
import { basename } from '../utils/path-utils';
import Tooltip from './shared/Tooltip';

function TitleBar(): React.JSX.Element {
  const openQuickOpen = useDialogStore((s) => s.openQuickOpen);
  const selectedCwd = useSessionStore((s) =>
    s.selectedSessionId ? s.sessions[s.selectedSessionId]?.cwd ?? null : null,
  );
  const latestSessionCwd = useLatestSessionCwd();
  const projectLabel = basename(selectedCwd ?? latestSessionCwd ?? '');
  const panelOpen = useTerminalPanelStore(
    (s) => s.panelVisible && Object.keys(s.terminals).length > 0,
  );

  return (
    <div className="relative h-[38px] shrink-0 [-webkit-app-region:drag] flex items-center justify-center">
      <button
        type="button"
        onClick={() => openQuickOpen('files')}
        className="[-webkit-app-region:no-drag] flex items-center gap-2.5
                   w-[350px] max-w-[40vw] h-[26px] px-3 rounded-md
                   bg-bg-secondary/50 border border-border-subtle
                   text-text-muted text-xs
                   hover:bg-bg-secondary/80 hover:border-border-default
                   transition-colors cursor-pointer select-none"
        aria-label="Search files and commands"
      >
        <Search size={13} strokeWidth={1.75} />
        <span className="flex-1 text-left truncate">{projectLabel || 'Search'}</span>
        <kbd className="text-xs text-text-muted">{formatKeys('P', true)}</kbd>
      </button>
      {/* TitleBar also renders on the loading/error screens, outside the app-level
          tooltip provider, so it carries its own. */}
      <RadixTooltip.Provider delayDuration={200}>
        <div className="absolute right-3 flex items-center gap-1">
          <Tooltip content={`Terminal Panel (${formatKeys('Ctrl+`', false)})`} side="bottom">
            <button
              type="button"
              onClick={() => executeAppCommand({ command: 'toggle-terminal-panel' })}
              className={`[-webkit-app-region:no-drag] flex items-center justify-center
                          w-[26px] h-[26px] rounded-md
                          transition-colors cursor-pointer
                          hover:bg-bg-secondary/80 hover:text-text-primary
                          ${panelOpen ? 'bg-bg-secondary/80 text-text-primary' : 'text-text-muted'}`}
              aria-label="Toggle terminal panel"
              aria-pressed={panelOpen}
            >
              <SquareTerminal size={15} strokeWidth={1.75} />
            </button>
          </Tooltip>
        </div>
      </RadixTooltip.Provider>
    </div>
  );
}

export default TitleBar;
