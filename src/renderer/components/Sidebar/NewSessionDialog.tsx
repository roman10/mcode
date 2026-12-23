import { useEffect, useRef, useState } from 'react';
import Dialog from '../shared/Dialog';
import { useDialogSubmission } from '../../hooks/useDialogSubmission';
import { AGENT_SESSION_TYPES, isAgentSessionType, getAgentDefinition, type AgentSessionType } from '@shared/session-agents';
import type { AccountProfileWithProviders, SessionCreateInput, SessionDefaultsSource } from '@shared/types';
import { AGENT_PERMISSION_MODES, EFFORT_LEVELS, PERMISSION_MODE_LABELS, type EffortLevel, type PermissionMode } from '@shared/constants';

import { pickDialogPermissionMode, rememberedPermissionModeKey } from '../../utils/new-session-permission-mode';
import { getDefaultsProject, loadNewSessionDefaults } from '../../utils/new-session-defaults';
import { getProjectName } from '../../utils/session-project';

const lastAgentKey = 'newSessionLastAgent';
const isMac = navigator.userAgent.includes('Mac');

/** The dialog's own last permission choice for an agent (null when never chosen). */
function loadRememberedPermissionMode(sessionType: string): Promise<string | null> {
  return window.mcode.preferences.get(rememberedPermissionModeKey(sessionType)).catch(() => null);
}

interface NewSessionDialogProps {
  open: boolean;
  initialSessionType?: AgentSessionType;
  onOpenChange(open: boolean): void;
  onCreate(input: SessionCreateInput): Promise<void>;
}

function NewSessionDialog({
  open,
  initialSessionType,
  onOpenChange,
  onCreate,
}: NewSessionDialogProps): React.JSX.Element {
  const [sessionType, setSessionType] = useState<AgentSessionType>(initialSessionType ?? 'claude');
  const [defaultsReady, setDefaultsReady] = useState(false);
  const [agentReady, setAgentReady] = useState(false);
  const directory = useRef<HTMLInputElement>(null);
  const focusOnReady = useRef(false);
  const [cwd, setCwd] = useState('');
  const [label, setLabel] = useState('');
  const [permissionMode, setPermissionMode] = useState<PermissionMode | ''>('');
  const [effort, setEffort] = useState<EffortLevel | ''>('');
  const [enableAutoMode, setEnableAutoMode] = useState(false);
  const [useWorktree, setUseWorktree] = useState(false);
  const [worktreeName, setWorktreeName] = useState('');
  const { run: submit, changeOpen, isSubmitting: isCreating, error: submitError } = useDialogSubmission(onOpenChange);
  const [accounts, setAccounts] = useState<AccountProfileWithProviders[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  // Board project captured when the dialog opens; null = global defaults.
  const [defaultsProject, setDefaultsProject] = useState<string | null>(null);
  const [defaultsSource, setDefaultsSource] = useState<SessionDefaultsSource>('global');
  const agentDefinition = getAgentDefinition(sessionType);
  const isClaude = agentDefinition?.dialogMode === 'full';
  const agentModes = AGENT_PERMISSION_MODES[sessionType] as readonly PermissionMode[] | undefined;

  useEffect(() => {
    setAgentReady(false);
    setDefaultsReady(false);
    if (!open) return;
    let active = true;
    window.mcode.sessions.launchEvent?.('opened');
    focusOnReady.current = true;
    setLabel('');
    setCwd('');
    setUseWorktree(false);
    setWorktreeName('');
    setDefaultsProject(getDefaultsProject());
    setDefaultsSource('global');
    async function selectInitialAgent(): Promise<void> {
      const agent = initialSessionType ?? await window.mcode.preferences.get(lastAgentKey).catch(() => null);
      if (!active) return;
      setSessionType(agent && isAgentSessionType(agent) ? agent : 'claude');
      setAgentReady(true);
    }
    void selectInitialAgent();
    return () => { active = false; };
  }, [open, initialSessionType]);

  useEffect(() => {
    if (!open || !agentReady) return;
    let active = true;
    setDefaultsReady(false);
    Promise.all([
      loadNewSessionDefaults(sessionType, defaultsProject),
      window.mcode.accounts.list().catch(() => []),
      loadRememberedPermissionMode(sessionType),
    ]).then(([defaults, list, rememberedMode]) => {
      if (!active) return;
      setAccounts(list);
      const account = list.find((a) => a.accountId === defaults?.accountId) ?? list.find((a) => a.isDefault);
      setSelectedAccountId(account?.accountId ?? '');
      setPermissionMode(pickDialogPermissionMode(sessionType, rememberedMode, defaults?.permissionMode));
      if (defaults?.cwd) setCwd(defaults.cwd);
      setEffort(defaults?.effort ?? '');
      setEnableAutoMode(defaults?.enableAutoMode === true);
      setDefaultsSource(defaults?.source ?? 'global');
      setDefaultsReady(true);
    });
    return () => { active = false; };
  }, [open, agentReady, sessionType, defaultsProject]);

  // React's autoFocus runs while the fieldset is disabled. Focus only on the
  // first load, so changing agent or retrying never steals focus.
  useEffect(() => {
    if (!open || !defaultsReady || !focusOnReady.current) return;
    focusOnReady.current = false;
    if (document.activeElement === document.body || document.activeElement?.getAttribute('role') === 'dialog') {
      directory.current?.focus();
    }
  }, [open, defaultsReady]);

  useEffect(() => {
    if (submitError) window.mcode.sessions.launchEvent?.('submit-failed');
  }, [submitError]);

  const handleBrowse = async (): Promise<void> => {
    const dir = await window.mcode.app.selectDirectory();
    if (dir) setCwd(dir);
  };

  const canCreate = defaultsReady && !!cwd.trim() && !isCreating;
  const handleSubmit = (e?: React.FormEvent): void => {
    e?.preventDefault();
    window.mcode.sessions.launchEvent?.(e ? 'submit' : 'submit-shortcut');
    if (!canCreate) {
      window.mcode.sessions.launchEvent?.('submit-blocked');
      return;
    }

    // Compute accountId for any agent with account profile support
    const defaultAccount = accounts.find((a) => a.isDefault);
    const isDefaultSelected = !selectedAccountId || selectedAccountId === defaultAccount?.accountId;
    const accountId = agentDefinition?.supportsAccountProfiles && !isDefaultSelected
      ? selectedAccountId : undefined;

    void submit(
      async () => {
        await onCreate({
          cwd: cwd.trim(),
          label: label.trim() || undefined,
          permissionMode: permissionMode || undefined,
          accountId,
          sessionType,
          ...(isClaude && {
            effort: effort || undefined,
            enableAutoMode,
            worktree: useWorktree ? worktreeName.trim() : undefined,
          }),
        });
        void window.mcode.preferences.set(lastAgentKey, sessionType).catch(() => {});
        // Remember this agent's permission choice (including "CLI setting") for next time.
        if (agentModes) {
          window.mcode.preferences
            .set(rememberedPermissionModeKey(sessionType), permissionMode)
            .catch(() => {});
        }
      },
      'Could not create the session. Try again.',
    );
  };

  // Cmd+Enter to submit — use ref to avoid stale closure
  const handleSubmitRef = useRef(handleSubmit);
  handleSubmitRef.current = handleSubmit;

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent): void => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (mod && e.key === 'Enter') {
        e.preventDefault();
        handleSubmitRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        if (event.target instanceof HTMLElement) event.target.focus();
      }}
      onOpenChange={(next) => {
        if (!next && !isCreating) window.mcode.sessions.launchEvent?.('dismiss');
        changeOpen(next);
      }}
      closeOnOverlayClick={false}
      title="New Session"
    >
      <form onSubmit={handleSubmit}>
        <fieldset className="space-y-4" disabled={isCreating || !defaultsReady}>
          {defaultsProject && defaultsSource !== 'global' && (
            <div
              data-testid="new-session-defaults-source"
              className="flex items-center gap-2 px-3 py-2 text-xs text-text-secondary bg-bg-elevated border border-border-subtle rounded"
            >
              <span aria-hidden="true" className="w-1.5 h-1.5 shrink-0 rounded-full bg-accent" />
              <span className="flex-1 min-w-0 truncate" title={defaultsProject}>
                {defaultsSource === 'project' ? (
                  <>Defaults from <b className="font-medium text-text-primary">{getProjectName(defaultsProject)}</b>&apos;s last session</>
                ) : (
                  <>
                    Folder from <b className="font-medium text-text-primary">{getProjectName(defaultsProject)}</b>
                    {defaultsSource === 'project-cwd' && (
                      <>{' · settings from your last '}{agentDefinition?.displayName ?? sessionType} session</>
                    )}
                  </>
                )}
              </span>
              {/* With 'project-folder' no session of this agent exists, so there are no global defaults to switch to. */}
              {defaultsSource !== 'project-folder' && (
                <button
                  type="button"
                  className="shrink-0 text-text-secondary hover:text-text-primary transition-colors"
                  onClick={() => setDefaultsProject(null)}
                >
                  Use global defaults
                </button>
              )}
            </div>
          )}

          {/* Agent type */}
          <div>
            <label htmlFor="new-session-agent" className="block text-sm text-text-secondary mb-1">
              Agent
            </label>
            <select
              className="w-full bg-bg-primary text-text-primary text-sm px-3 py-2 border border-border-default rounded focus:border-border-focus outline-none"
              id="new-session-agent"
              value={sessionType}
              onChange={(e) => setSessionType(e.target.value as AgentSessionType)}
            >
              {AGENT_SESSION_TYPES.map((type) => (
                <option key={type} value={type}>
                  {getAgentDefinition(type)!.displayName}
                </option>
              ))}
            </select>
          </div>

          {/* Working directory */}
          <div>
            <label className="block text-sm text-text-secondary mb-1">
              Working directory
            </label>
            <div className="flex gap-2">
              <input
                className="flex-1 bg-bg-primary text-text-primary text-sm px-3 py-2 border border-border-default rounded focus:border-border-focus outline-none"
                value={cwd}
                onChange={(e) => setCwd(e.target.value)}
                placeholder="/path/to/project"
                ref={directory}
              />
              <button
                type="button"
                className="px-3 py-2 text-sm bg-bg-secondary text-text-secondary border border-border-default rounded hover:bg-bg-elevated transition-colors"
                onClick={handleBrowse}
              >
                Browse
              </button>
            </div>
          </div>

          {/* Label */}
          <div>
            <label className="block text-sm text-text-secondary mb-1">
              Label (optional)
            </label>
            <input
              className="w-full bg-bg-primary text-text-primary text-sm px-3 py-2 border border-border-default rounded focus:border-border-focus outline-none"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="My session"
            />
          </div>

          {/* Permission mode — shown for any agent with permission modes */}
          {agentModes && agentModes.length > 0 && (
            <div>
              <label className="block text-sm text-text-secondary mb-1">
                Permission mode
              </label>
              <select
                aria-label="Permission mode"
                className="w-full bg-bg-primary text-text-primary text-sm px-3 py-2 border border-border-default rounded focus:border-border-focus outline-none"
                value={permissionMode}
                onChange={(e) => {
                  const value = e.target.value;
                  setPermissionMode(
                    value === '' || agentModes.includes(value as PermissionMode)
                      ? (value as PermissionMode | '')
                      : '',
                  );
                }}
              >
                <option value="">CLI setting</option>
                {agentModes.map((mode) => (
                  <option key={mode} value={mode}>
                    {PERMISSION_MODE_LABELS[mode] ?? mode}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Account — shown for any agent with account profile support */}
          {agentDefinition?.supportsAccountProfiles && accounts.length > 1 && (
            <div>
              <label className="block text-sm text-text-secondary mb-1">
                Account
              </label>
              <select
                className="w-full bg-bg-primary text-text-primary text-sm px-3 py-2 border border-border-default rounded focus:border-border-focus outline-none"
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
              >
                {accounts.map((account) => (
                  <option key={account.accountId} value={account.accountId}>
                    {account.name}{account.providers?.[sessionType]?.identity ? ` (${account.providers[sessionType]!.identity})` : ''}
                    {account.isDefault ? ' — default' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Claude-specific fields */}
          {isClaude && (
            <>
              {/* Effort */}
              <div>
                <label className="block text-sm text-text-secondary mb-1">
                  Effort
                </label>
                <select
                  className="w-full bg-bg-primary text-text-primary text-sm px-3 py-2 border border-border-default rounded focus:border-border-focus outline-none"
                  value={effort}
                  onChange={(e) => {
                    const value = e.target.value;
                    setEffort(
                      value === '' || EFFORT_LEVELS.includes(value as EffortLevel)
                        ? (value as EffortLevel | '')
                        : '',
                    );
                  }}
                >
                  <option value="">CLI setting</option>
                  {EFFORT_LEVELS.map((level) => (
                    <option key={level} value={level}>
                      {level}
                    </option>
                  ))}
                </select>
              </div>

              {/* Enable auto mode */}
              <div>
                <label className="flex items-center gap-2 text-sm text-text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={enableAutoMode}
                    onChange={(e) => setEnableAutoMode(e.target.checked)}
                  />
                  Enable auto mode (unlocks in Shift+Tab cycle)
                </label>
              </div>

              {/* Worktree */}
              <div>
                <label className="flex items-center gap-2 text-sm text-text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={useWorktree}
                    onChange={(e) => {
                      setUseWorktree(e.target.checked);
                      if (!e.target.checked) setWorktreeName('');
                    }}
                  />
                  Run in isolated worktree
                </label>
                {useWorktree && (
                  <input
                    className="w-full mt-2 bg-bg-primary text-text-primary text-sm px-3 py-2 border border-border-default rounded focus:border-border-focus outline-none"
                    value={worktreeName}
                    onChange={(e) => setWorktreeName(e.target.value)}
                    placeholder="Auto-generated if empty"
                  />
                )}
              </div>
            </>
          )}
        </fieldset>

        {submitError && (
          <p className="mt-3 break-words text-sm text-danger" role="alert">{submitError}</p>
        )}

        {/* Actions */}
        <div className="flex justify-end gap-3 mt-6">
          <button
            type="button"
            className="inline-flex items-center px-4 py-2 text-sm text-text-secondary hover:text-text-primary transition-colors"
            disabled={isCreating}
            onClick={() => {
              window.mcode.sessions.launchEvent?.('cancel');
              changeOpen(false);
            }}
          >
            Cancel
            <kbd className="ml-2 text-xs opacity-70 font-mono">Esc</kbd>
          </button>
          <button
            type="submit"
            onClick={e => window.mcode.sessions.launchEvent?.(e.detail ? 'create-click' : 'keyboard-activate')}
            disabled={!canCreate}
            className="inline-flex items-center px-4 py-2 text-sm bg-accent text-text-inverse rounded hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed transition-opacity"
          >
            {isCreating ? 'Creating...' : !defaultsReady ? 'Loading…' : (
              <>
                Create Session
                <kbd className="ml-2 text-xs opacity-70 font-mono">
                  {isMac ? '⌘↵' : 'Ctrl+↵'}
                </kbd>
              </>
            )}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export default NewSessionDialog;
