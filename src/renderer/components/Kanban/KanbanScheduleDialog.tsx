import { useId, useState } from 'react';
import { hasLiveTaskQueue } from '@shared/session-capabilities';
import type { SessionInfo } from '@shared/types';
import { useDialogSubmission } from '../../hooks/useDialogSubmission';
import { useRelativeTimeTick } from '../../hooks/useRelativeTime';
import { formatScheduleTime, getSchedulePresets, localInputToIso, toLocalInput } from '../../utils/session-schedule';
import type { SchedulePreset } from '../../utils/session-schedule';
import Dialog from '../shared/Dialog';

const isMac = navigator.userAgent.includes('Mac');

const FIELD =
  'w-full rounded border border-border-default bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-border-focus';

interface KanbanScheduleDialogProps {
  session: SessionInfo;
  onClose(): void;
  onRestoreFocus(): void;
}

/**
 * Parks a session until a time, or edits its schedule. Mount it to open it:
 * the form is filled once, so a schedule that fires or changes meanwhile does
 * not overwrite what the user is typing.
 */
function KanbanScheduleDialog({ session, onClose, onRestoreFocus }: KanbanScheduleDialogProps): React.JSX.Element {
  const ids = useId();
  const [initial] = useState(() => {
    if (session.schedule) {
      return { schedule: session.schedule, preset: null, time: toLocalInput(new Date(session.schedule.at)) };
    }
    const tomorrow = getSchedulePresets(new Date()).find(({ id }) => id === 'tomorrow')!;
    return { schedule: null, preset: tomorrow.id, time: toLocalInput(tomorrow.at) };
  });
  const [preset, setPreset] = useState<SchedulePreset['id'] | null>(initial.preset);
  const [time, setTime] = useState(initial.time);
  const [note, setNote] = useState(initial.schedule?.note ?? '');
  const [prompt, setPrompt] = useState(initial.schedule?.prompt ?? '');
  const { run, changeOpen, isSubmitting, error } = useDialogSubmission((open) => { if (!open) onClose(); });
  useRelativeTimeTick(); // "Today 18:00" and the countdown follow the clock while the dialog is open

  const isEdit = initial.schedule !== null;
  const canSendPrompt = hasLiveTaskQueue(session);
  const promptToSend = canSendPrompt ? prompt.trim() : '';
  // An untouched time is kept as it was: the input drops seconds and cannot
  // tell apart the two passes through a repeated hour when DST ends.
  const at = initial.schedule && time === initial.time ? initial.schedule.at : localInputToIso(time);

  const submit = (): void => {
    void run(async () => {
      if (!at) throw new Error('Pick a date and time.');
      if (Date.parse(at) <= Date.now()) throw new Error('Pick a time in the future.');
      await window.mcode.schedules.set(session.sessionId, {
        at,
        note: note.trim() || null,
        prompt: promptToSend || null,
      });
    }, 'Could not save the schedule. Try again.');
  };

  const submitLabel = isEdit ? 'Save' : promptToSend ? 'Schedule' : 'Set reminder';

  return (
    <Dialog
      open
      onOpenChange={changeOpen}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        onRestoreFocus();
      }}
      closeOnOverlayClick={false}
      title={`${isEdit ? 'Edit schedule for' : 'Schedule'} “${session.label}”`}
      width="w-[520px]"
      className="break-words"
    >
      <form
        noValidate
        onSubmit={(event) => { event.preventDefault(); submit(); }}
        onKeyDown={(event) => {
          if ((isMac ? event.metaKey : event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            submit();
          }
        }}
      >
        <fieldset className="space-y-4" disabled={isSubmitting}>
          <div>
            <div role="group" aria-label="Quick times" className="mb-2 flex flex-wrap gap-1.5">
              {getSchedulePresets(new Date()).map(({ id, label, at: presetAt }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={preset === id}
                  className={`rounded border px-2.5 py-1 text-ui transition-colors ${
                    preset === id
                      ? 'border-status-scheduled bg-status-scheduled/10 text-status-scheduled'
                      : 'border-border-default text-text-secondary hover:bg-bg-hover'
                  }`}
                  onClick={() => { setPreset(id); setTime(toLocalInput(presetAt)); }}
                >
                  {label}
                </button>
              ))}
            </div>
            <label htmlFor={`${ids}-time`} className="mb-1 block text-sm text-text-secondary">Time</label>
            <input
              id={`${ids}-time`}
              type="datetime-local"
              className={`${FIELD} [color-scheme:dark]`}
              value={time}
              onChange={(event) => { setPreset(null); setTime(event.target.value); }}
            />
            {/* Echoes the time as understood, which also shows where a time skipped by DST lands. */}
            {at && <p className="mt-1 text-xs tabular-nums text-text-muted">{formatScheduleTime(at, Date.now())}</p>}
          </div>

          <div>
            <label htmlFor={`${ids}-note`} className="mb-1 block text-sm text-text-secondary">Note</label>
            <input
              id={`${ids}-note`}
              type="text"
              className={FIELD}
              value={note}
              placeholder="What is it waiting for?"
              onChange={(event) => setNote(event.target.value)}
            />
          </div>

          {canSendPrompt ? (
            <div>
              <label htmlFor={`${ids}-prompt`} className="mb-1 block text-sm text-text-secondary">Prompt to send then</label>
              <textarea
                id={`${ids}-prompt`}
                aria-describedby={`${ids}-hint`}
                rows={4}
                className={`${FIELD} resize-none`}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
              />
              <p id={`${ids}-hint`} className="mt-1 text-xs text-text-muted">
                Leave the prompt empty to get a reminder instead.
              </p>
            </div>
          ) : (
            <p className="text-xs text-text-muted">
              This session cannot receive prompts from mcode, so you get a reminder at that time.
            </p>
          )}
        </fieldset>

        {error && <p role="alert" className="mt-3 break-words text-sm text-danger">{error}</p>}

        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            className="inline-flex items-center px-4 py-2 text-sm text-text-secondary transition-colors hover:text-text-primary"
            disabled={isSubmitting}
            onClick={() => changeOpen(false)}
          >
            Cancel
            <kbd className="ml-2 font-mono text-xs opacity-70">Esc</kbd>
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center rounded bg-accent px-4 py-2 text-sm text-text-inverse transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? 'Saving…' : (
              <>
                {submitLabel}
                <kbd className="ml-2 font-mono text-xs opacity-70">{isMac ? '⌘↵' : 'Ctrl+↵'}</kbd>
              </>
            )}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export default KanbanScheduleDialog;
