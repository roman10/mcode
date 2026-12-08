import { useEffect, useMemo, useRef, useState } from 'react';
import { useSessionStore } from '../../stores/session-store';
import { formatShortTime } from '../../hooks/useRelativeTime';
import { useDialogSubmission } from '../../hooks/useDialogSubmission';
import { useTextInsertTarget } from '../../hooks/useTextInsertTarget';
import Dialog from './Dialog';
import SlashCommandAutocomplete from './SlashCommandAutocomplete';
import FileAutocomplete from './FileAutocomplete';
import { buildModeCycle, TASK_PERMISSION_MODE_LABELS } from '@shared/task-utils';
import { canSessionBeTaskTarget, canSessionBePlanResponseTarget } from '@shared/session-capabilities';
import { getAgentDefinition } from '@shared/session-agents';
import { buildPromptTaskInput } from '../../utils/prompt-task';
import type { CreateTaskInput, UpdateTaskInput, TaskPermissionMode, PlanModeActionType, Task } from '@shared/types';

const isMac = navigator.userAgent.includes('Mac');

type TaskType = 'prompt' | 'planResponse';

interface CreateTaskDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  onCreate(input: CreateTaskInput): Promise<unknown>;
  onEdit?(taskId: number, input: UpdateTaskInput): Promise<unknown>;
  editTask?: Task;
  defaultTargetSessionId?: string;
  defaultCwd?: string;
  defaultTaskType?: TaskType;
}

function CreateTaskDialog({
  open,
  onOpenChange,
  onCreate,
  onEdit,
  editTask,
  defaultTargetSessionId,
  defaultCwd,
  defaultTaskType,
}: CreateTaskDialogProps): React.JSX.Element {
  const isEditMode = editTask != null;
  const [taskType, setTaskType] = useState<TaskType>(defaultTaskType ?? 'prompt');
  const [prompt, setPrompt] = useState('');
  const [cwd, setCwd] = useState(defaultCwd ?? '');
  const [targetSessionId, setTargetSessionId] = useState(defaultTargetSessionId ?? '');
  const [permissionMode, setPermissionMode] = useState<TaskPermissionMode | ''>('');
  const [planAction, setPlanAction] = useState<PlanModeActionType>('auto-accept');
  const { run: submit, changeOpen, isSubmitting: isCreating, error: submitError } = useDialogSubmission(onOpenChange);
  const [cursorPos, setCursorPos] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useTextInsertTarget(open && !isCreating, textareaRef, setPrompt, setCursorPos);

  const sessions = useSessionStore((s) => s.sessions);

  // Valid targets depend on task type
  const targetableSessions = useMemo(
    () => Object.values(sessions).filter(
      (s) => taskType === 'planResponse' ? canSessionBePlanResponseTarget(s) : canSessionBeTaskTarget(s),
    ),
    [sessions, taskType],
  );

  // Show plan mode toggle whenever any session can receive a plan response,
  // independent of the currently selected session. The toggle changes which
  // sessions appear in the dropdown, so it must not depend on the selection.
  const anyPlanModeTargets = useMemo(
    () => Object.values(sessions).some((s) => canSessionBePlanResponseTarget(s)),
    [sessions],
  );

  // Available permission modes based on selected target session
  const selectedSession = targetSessionId ? sessions[targetSessionId] : undefined;
  const selectedAgentDef = getAgentDefinition(selectedSession?.sessionType);
  const selectedAgentName = selectedAgentDef?.displayName ?? 'Claude Code';
  const supportsPlanMode = selectedAgentDef?.supportsPlanMode ?? false;
  const slashSessionType = selectedSession?.sessionType === 'terminal'
    ? 'claude'
    : selectedSession?.sessionType ?? 'claude';
  const availableModes = useMemo(
    () => (selectedSession ? buildModeCycle(selectedSession) : []),
    [selectedSession],
  );

  // Reset permissionMode when target session changes and current selection is unavailable
  useEffect(() => {
    if (permissionMode && availableModes.length > 0 && !availableModes.includes(permissionMode)) {
      setPermissionMode('');
    }
  }, [availableModes, permissionMode]);

  // When target session changes and doesn't support plan mode, reset taskType
  useEffect(() => {
    if (taskType === 'planResponse' && selectedSession && !supportsPlanMode) {
      setTaskType('prompt');
    }
  }, [taskType, selectedSession, supportsPlanMode]);

  const targetIsAvailable = targetableSessions.some((s) => s.sessionId === targetSessionId);
  const targetIsLocked = isEditMode || (targetIsAvailable && targetSessionId === defaultTargetSessionId);

  // Reset form and load defaults when dialog opens
  const prevOpenRef = useRef(false);
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      if (editTask) {
        // Edit mode: pre-fill from existing task
        const isPlan = editTask.planModeAction != null;
        setTaskType(isPlan ? 'planResponse' : 'prompt');
        setPrompt(editTask.prompt);
        setCwd(editTask.cwd);
        setTargetSessionId(editTask.targetSessionId ?? '');
        setPermissionMode(editTask.permissionMode ?? '');
        setPlanAction(editTask.planModeAction?.action ?? 'auto-accept');
      } else {
        // Create mode: reset form
        setTaskType(defaultTaskType ?? 'prompt');
        setPrompt('');
        setCwd(defaultCwd ?? '');
        setTargetSessionId(defaultTargetSessionId ?? '');
        setPermissionMode('');
        setPlanAction('auto-accept');
        if (!defaultCwd) {
          window.mcode.sessions.getLastDefaults().then((defaults) => {
            if (!defaults) return;
            setCwd(defaults.cwd);
          });
        }
      }
      setCursorPos(0);
    }
    prevOpenRef.current = open;
  }, [open, defaultCwd, defaultTargetSessionId, defaultTaskType, editTask]);

  // In plan response mode, lock CWD to target session's cwd
  useEffect(() => {
    if (taskType === 'planResponse' && selectedSession?.cwd) {
      setCwd(selectedSession.cwd);
    }
  }, [taskType, selectedSession?.cwd]);

  const handleBrowse = async (): Promise<void> => {
    const dir = await window.mcode.app.selectDirectory();
    if (dir) setCwd(dir);
  };

  const isPlanResponse = taskType === 'planResponse';
  const needsPrompt = !isPlanResponse || planAction === 'revise';

  const handleSubmit = (e?: React.FormEvent): void => {
    e?.preventDefault();
    if ((needsPrompt && !prompt.trim()) || !cwd.trim() || (!isEditMode && !targetIsAvailable) || isCreating) return;

    const finalPrompt = needsPrompt ? prompt.trim() : 'Proceed';

    if (isEditMode && onEdit) {
      // Edit mode: only send changed fields
      const updates: UpdateTaskInput = {};
      if (finalPrompt !== editTask.prompt) updates.prompt = finalPrompt;
      const newPlanAction = taskType === 'planResponse' ? { action: planAction } : null;
      const oldPlanAction = editTask.planModeAction;
      if (newPlanAction?.action !== oldPlanAction?.action) {
        updates.planModeAction = newPlanAction;
      }
      void submit(() => onEdit(editTask.id, updates), 'Could not save the task. Try again.');
    } else {
      void submit(() => onCreate({
        ...buildPromptTaskInput({
          prompt: finalPrompt,
          cwd,
          targetSessionId,
          permissionMode: taskType === 'prompt' ? permissionMode : '',
        }),
        ...(taskType === 'planResponse' ? { planModeAction: { action: planAction } } : {}),
      }), 'Could not create the task. Try again.');
    }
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
      onOpenChange={changeOpen}
      closeOnOverlayClick={false}
      title={isEditMode
        ? (isPlanResponse ? 'Edit Plan Mode Response' : 'Edit Task')
        : (isPlanResponse ? 'Queue Plan Mode Response' : 'New Task')
      }
    >
      <form onSubmit={handleSubmit}>
        <fieldset className="space-y-4" disabled={isCreating}>
          {/* Target session — placed first so task type toggle can react to it */}
          <div>
            <label className="block text-sm text-text-secondary mb-1">
              Target session
            </label>
            <select
              className="w-full bg-bg-primary text-text-primary text-sm px-3 py-2 border border-border-default rounded focus:border-border-focus outline-none disabled:opacity-60"
              value={targetSessionId}
              onChange={(e) => setTargetSessionId(e.target.value)}
              disabled={targetIsLocked}
            >
              <option value="" disabled>Select a session...</option>
              {!!targetSessionId && !targetIsAvailable && (
                <option value={targetSessionId} disabled>{selectedSession?.label || 'Selected session'} (unavailable)</option>
              )}
              {targetableSessions.map((s) => (
                <option key={s.sessionId} value={s.sessionId}>
                  {s.label || s.sessionId.slice(0, 8)} — {s.status} · {formatShortTime(s.startedAt)}
                </option>
              ))}
            </select>
          </div>

          {/* Task type toggle — shown when any session can receive a plan response, hidden in edit mode */}
          {anyPlanModeTargets && !isEditMode && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setTaskType('prompt')}
                className={`flex-1 py-2 text-sm rounded border transition-colors ${
                  !isPlanResponse
                    ? 'border-accent bg-accent/10 text-accent'
                    : 'border-border-default text-text-secondary hover:bg-bg-elevated'
                }`}
              >
                New prompt
              </button>
              <button
                type="button"
                onClick={() => setTaskType('planResponse')}
                className={`flex-1 py-2 text-sm rounded border transition-colors ${
                  isPlanResponse
                    ? 'border-accent bg-accent/10 text-accent'
                    : 'border-border-default text-text-secondary hover:bg-bg-elevated'
                }`}
              >
                Plan Mode response
              </button>
            </div>
          )}

          {/* Plan action radio list — only in plan response mode */}
          {isPlanResponse && (
            <div className="space-y-1">
              {([
                {
                  value: 'auto-accept' as const,
                  label: 'Yes, auto-accept edits',
                  active: 'border-success bg-success/10 text-success',
                  radio: 'border-success',
                  dot: 'bg-success',
                },
                {
                  value: 'manual-approve' as const,
                  label: 'Yes, manually approve edits',
                  active: 'border-info bg-info/10 text-info',
                  radio: 'border-info',
                  dot: 'bg-info',
                },
                {
                  value: 'revise' as const,
                  label: 'Tell Claude what to change',
                  active: 'border-warning bg-warning/10 text-warning',
                  radio: 'border-warning',
                  dot: 'bg-warning',
                },
              ]).map(({ value, label, active, radio, dot }) => (
                <label
                  key={value}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded border cursor-pointer transition-colors ${
                    planAction === value
                      ? active
                      : 'border-transparent text-text-secondary hover:bg-bg-elevated'
                  }`}
                  onClick={() => { if (!isCreating) setPlanAction(value); }}
                >
                  <span className={`shrink-0 w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center ${
                    planAction === value ? radio : 'border-text-muted'
                  }`}>
                    {planAction === value && (
                      <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
                    )}
                  </span>
                  <span className="text-sm">{label}</span>
                </label>
              ))}
            </div>
          )}

          {/* Prompt — hidden for non-revise plan actions */}
          {(!isPlanResponse || planAction === 'revise') && (
            <div>
              <label className="block text-sm text-text-secondary mb-1">
                {isPlanResponse ? 'Tell Claude what to change' : 'Prompt'}
              </label>
              <div className="relative">
                <textarea
                  ref={textareaRef}
                  className="w-full bg-bg-primary text-text-primary text-sm px-3 py-2 border border-border-default rounded focus:border-border-focus outline-none resize-none"
                  rows={isPlanResponse ? 3 : 4}
                  value={prompt}
                  onChange={(e) => {
                    setPrompt(e.target.value);
                    setCursorPos(e.target.selectionStart ?? 0);
                  }}
                  onClick={(e) => setCursorPos((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
                  onKeyUp={(e) => setCursorPos((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
                  placeholder={isPlanResponse ? 'what should be changed in the plan' : `What should ${selectedAgentName} work on?`}
                  autoFocus={!!defaultTargetSessionId}
                />
                <SlashCommandAutocomplete
                  prompt={prompt}
                  cwd={cwd}
                  sessionType={slashSessionType}
                  textareaRef={textareaRef}
                  onSelect={(text) => { setPrompt(text); setCursorPos(text.length); }}
                />
                <FileAutocomplete
                  text={prompt}
                  cursorPos={cursorPos}
                  cwd={cwd}
                  textareaRef={textareaRef}
                  onSelect={(newText, newPos) => {
                    setPrompt(newText);
                    setCursorPos(newPos);
                    requestAnimationFrame(() => {
                      const ta = textareaRef.current;
                      if (ta) { ta.selectionStart = newPos; ta.selectionEnd = newPos; }
                    });
                  }}
                />
              </div>
            </div>
          )}

          {/* Working directory */}
          <div>
            <label className="block text-sm text-text-secondary mb-1">
              Working directory
            </label>
            <div className="flex gap-2">
              <input
                className="flex-1 bg-bg-primary text-text-primary text-sm px-3 py-2 border border-border-default rounded focus:border-border-focus outline-none disabled:opacity-60"
                value={cwd}
                onChange={(e) => setCwd(e.target.value)}
                placeholder="/path/to/project"
                disabled={isEditMode || isPlanResponse}
              />
              {!isPlanResponse && !isEditMode && (
                <button
                  type="button"
                  className="px-3 py-2 text-sm bg-bg-secondary text-text-secondary border border-border-default rounded hover:bg-bg-elevated transition-colors"
                  onClick={handleBrowse}
                >
                  Browse
                </button>
              )}
            </div>
          </div>

          {/* Permission mode — hidden in plan response mode and edit mode */}
          {!isPlanResponse && !isEditMode && (
            <div>
              <label className="block text-sm text-text-secondary mb-1">
                Permission mode
              </label>
              <select
                className="w-full bg-bg-primary text-text-primary text-sm px-3 py-2 border border-border-default rounded focus:border-border-focus outline-none disabled:opacity-60"
                value={permissionMode}
                onChange={(e) => setPermissionMode(e.target.value as TaskPermissionMode | '')}
                disabled={!targetSessionId}
              >
                <option value="">Don&apos;t change</option>
                {availableModes.map((mode) => (
                  <option key={mode} value={mode}>
                    {TASK_PERMISSION_MODE_LABELS[mode as TaskPermissionMode] ?? mode}
                  </option>
                ))}
              </select>
            </div>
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
            onClick={() => changeOpen(false)}
          >
            Cancel
            <kbd className="ml-2 text-xs opacity-70 font-mono">Esc</kbd>
          </button>
          <button
            type="submit"
            disabled={(needsPrompt && !prompt.trim()) || !cwd.trim() || (!isEditMode && !targetIsAvailable) || isCreating}
            className="inline-flex items-center px-4 py-2 text-sm bg-accent text-text-inverse rounded hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed transition-opacity"
          >
            {isCreating ? (isEditMode ? 'Saving...' : 'Creating...') : (
              <>
                {isEditMode
                  ? 'Save'
                  : (isPlanResponse ? 'Queue Plan Mode Response' : 'Create Task')
                }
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

export default CreateTaskDialog;
