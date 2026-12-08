import { useEffect, useState } from 'react';
import { SCROLLBACK_PRESETS } from '@shared/constants';
import { TERMINAL_FONT_SIZE_MAX, TERMINAL_FONT_SIZE_MIN } from '@shared/app-settings';
import type { McpServerStatus } from '@shared/types';
import { useSettingsStore } from '../stores/settings-store';
import Dialog from './shared/Dialog';
import SegmentedControl from './shared/SegmentedControl';
import Switch from './shared/Switch';
import McpServerStatusLine from './Settings/McpServerStatusLine';
import SettingRow from './Settings/SettingRow';
import SettingsSection from './Settings/SettingsSection';
import StatusChip from './Settings/StatusChip';
import UpdateStatus from './Settings/UpdateStatus';

interface SettingsDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

function SettingsDialog({ open, onOpenChange }: SettingsDialogProps): React.JSX.Element {
  const [preventSleep, setPreventSleep] = useState(true);
  const [sleepBlocking, setSleepBlocking] = useState(false);
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus | null>(null);
  const [version, setVersion] = useState('');

  const settings = useSettingsStore((s) => s.settings);
  const setSetting = useSettingsStore((s) => s.set);

  useEffect(() => {
    if (!open) return;
    const { preferences, app } = window.mcode;
    // Main writes some settings directly (e.g. commits_set_scan_mode), so
    // re-read the stored values rather than trust the startup snapshot.
    useSettingsStore.getState().load().catch(() => {});
    preferences
      .getSleepStatus()
      .then((status) => {
        setPreventSleep(status.enabled);
        setSleepBlocking(status.blocking);
      })
      .catch(() => {});
    app.getMcpServerStatus().then(setMcpStatus).catch(() => {});
    app.getVersion().then(setVersion).catch(() => {});
  }, [open]);

  const handlePreventSleep = (next: boolean): void => {
    setPreventSleep(next);
    window.mcode.preferences
      .setPreventSleep(next)
      .then(() => window.mcode.preferences.getSleepStatus())
      .then((status) => setSleepBlocking(status.blocking))
      .catch(() => setPreventSleep(!next));
  };

  const fontSize = settings.terminalFontSize;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Settings"
      width="w-[600px]"
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
    >
      <SettingsSection title="Sessions">
        <SettingRow
          title="Prevent sleep while agents are running"
          description="Keeps your Mac awake while any agent session is working. The screen can still dim."
          control={(id) => <Switch id={id} checked={preventSleep} onChange={handlePreventSleep} />}
        >
          {preventSleep && (
            <StatusChip tone={sleepBlocking ? 'ok' : 'idle'}>
              {sleepBlocking ? 'Keeping your Mac awake now' : 'Idle — no agent is working'}
            </StatusChip>
          )}
        </SettingRow>
        <SettingRow
          title="Ask before closing with running sessions"
          description="Closing the window leaves agent sessions running in the background; this asks first."
          control={(id) => (
            <Switch
              id={id}
              checked={settings.confirmCloseWithSessions}
              onChange={(v) => setSetting('confirmCloseWithSessions', v)}
            />
          )}
        />
      </SettingsSection>

      <SettingsSection title="Notifications">
        <SettingRow
          title="Notify when a session needs you"
          description="Shows a macOS notification when an agent waits for a permission, plan or answer while mcode is in the background."
          control={(id) => (
            <Switch
              id={id}
              checked={settings.notifyOnAttention}
              onChange={(v) => setSetting('notifyOnAttention', v)}
            />
          )}
        />
        <SettingRow
          title="Show count on Dock icon"
          description="Number of sessions waiting for you."
          control={(id) => (
            <Switch id={id} checked={settings.dockBadge} onChange={(v) => setSetting('dockBadge', v)} />
          )}
        />
      </SettingsSection>

      <SettingsSection title="Terminal">
        <SettingRow
          title="Font size"
          description="For every terminal. ⌘+ and ⌘− zoom one terminal; ⌘0 resets it to this size."
          control={(id) => (
            <div className="inline-flex items-center rounded-md border border-border-default bg-bg-primary text-sm">
              <button
                type="button"
                aria-label="Decrease font size"
                disabled={fontSize <= TERMINAL_FONT_SIZE_MIN}
                onClick={() => setSetting('terminalFontSize', fontSize - 1)}
                className="px-2.5 py-0.5 text-text-secondary hover:text-text-primary disabled:opacity-40"
              >
                −
              </button>
              <output
                id={id}
                aria-live="polite"
                className="min-w-[52px] border-x border-border-default px-2 py-0.5 text-center text-text-primary tabular-nums"
              >
                {fontSize} px
              </output>
              <button
                type="button"
                aria-label="Increase font size"
                disabled={fontSize >= TERMINAL_FONT_SIZE_MAX}
                onClick={() => setSetting('terminalFontSize', fontSize + 1)}
                className="px-2.5 py-0.5 text-text-secondary hover:text-text-primary disabled:opacity-40"
              >
                +
              </button>
            </div>
          )}
        />
        <SettingRow
          title="Default scrollback"
          description="Lines each terminal keeps. Override one session from its right-click menu."
          control={(id) => (
            <select
              id={id}
              className="rounded border border-border-default bg-bg-primary px-2 py-1 text-sm text-text-primary"
              value={settings.defaultScrollbackLines}
              onChange={(e) => setSetting('defaultScrollbackLines', Number(e.target.value))}
            >
              {SCROLLBACK_PRESETS.map((v) => (
                <option key={v} value={v}>
                  {v.toLocaleString()} lines
                </option>
              ))}
            </select>
          )}
        />
        <SettingRow
          title="Keep scrollback when agents redraw"
          description="Keeps history when Claude Code, Codex or Copilot redraw their screen. Can leave stray fragments on screen, so it is off by default."
          control={(id) => (
            <Switch
              id={id}
              checked={settings.terminalPreserveScrollback}
              onChange={(v) => setSetting('terminalPreserveScrollback', v)}
            />
          )}
        />
      </SettingsSection>

      <SettingsSection title="Editor">
        <SettingRow
          title="Vim keybindings"
          description="In the file viewer. :w saves, :q closes."
          control={(id) => (
            <Switch
              id={id}
              checked={settings.editorVimEnabled}
              onChange={(v) => setSetting('editorVimEnabled', v)}
            />
          )}
        />
      </SettingsSection>

      <SettingsSection title="Layout">
        <SettingRow
          title="Kanban project switcher"
          description="How the Kanban view picks a project."
          control={(id) => (
            <SegmentedControl
              id={id}
              label="Kanban project switcher"
              value={settings.kanbanProjectSwitcher}
              onChange={(v) => setSetting('kanbanProjectSwitcher', v)}
              options={[
                { value: 'dropdown', label: 'Dropdown' },
                { value: 'tabs', label: 'Tabs' },
              ]}
            />
          )}
        />
        <SettingRow
          title="Show Activity tab"
          description="Sidebar tab listing Claude Code hook events."
          control={(id) => (
            <Switch
              id={id}
              checked={settings.showActivityTab}
              onChange={(v) => setSetting('showActivityTab', v)}
            />
          )}
        />
        <SettingRow
          title="Commits counted"
          description="Which commits the stats and heatmap include."
          control={(id) => (
            <SegmentedControl
              id={id}
              label="Commits counted"
              value={settings.commitScanAllBranches ? 'all' : 'main'}
              onChange={(v) => setSetting('commitScanAllBranches', v === 'all')}
              options={[
                { value: 'main', label: 'Main branch' },
                { value: 'all', label: 'All branches' },
              ]}
            />
          )}
        />
      </SettingsSection>

      <SettingsSection title="Integrations">
        <SettingRow
          title="MCP server"
          description="Lets external agents and tools control mcode over localhost."
          control={(id) => (
            <Switch
              id={id}
              checked={settings.mcpServerEnabled}
              onChange={(v) => setSetting('mcpServerEnabled', v)}
            />
          )}
        >
          <McpServerStatusLine enabled={settings.mcpServerEnabled} status={mcpStatus} />
        </SettingRow>
      </SettingsSection>

      <div className="flex items-center justify-between mt-4 pt-3 border-t border-border-subtle">
        <UpdateStatus version={version} />
        <button
          type="button"
          className="inline-flex items-center px-4 py-2 text-sm text-text-secondary hover:text-text-primary transition-colors"
          onClick={() => onOpenChange(false)}
        >
          Done
          <kbd className="ml-2 text-xs opacity-70 font-mono">Esc</kbd>
        </button>
      </div>
    </Dialog>
  );
}

export default SettingsDialog;
