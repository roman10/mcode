import { useState } from 'react';
import type { Task } from '@shared/types';
import { useTaskStore } from '../../stores/task-store';
import Dialog from '../shared/Dialog';

function FailedTaskRow({ task }: { task: Task }): React.JSX.Element {
  const [copyFeedback, setCopyFeedback] = useState<'copied' | 'error' | null>(null);

  const copyPrompt = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(task.prompt);
      setCopyFeedback('copied');
    } catch {
      setCopyFeedback('error');
    }
  };

  return (
    <li className="border-b border-border-subtle py-3 last:border-b-0">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-xs text-text-muted" title={task.cwd}>{task.cwd}</span>
        <button
          type="button"
          className="shrink-0 rounded border border-border-default px-2 py-1 text-xs text-text-secondary hover:bg-bg-primary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus"
          aria-label={`Copy prompt for task ${task.id}`}
          onClick={() => void copyPrompt()}
        >
          Copy prompt
        </button>
      </div>
      <p className="mt-1 break-words text-sm text-danger">{task.error || 'The task failed.'}</p>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-text-primary">{task.prompt}</p>
      {copyFeedback && (
        <p role="status" className={`mt-1 text-xs ${copyFeedback === 'copied' ? 'text-success' : 'text-danger'}`}>
          {copyFeedback === 'copied' ? 'Prompt copied.' : 'Could not copy the prompt. Select and copy it here.'}
        </p>
      )}
    </li>
  );
}

interface FailedTasksDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

export default function FailedTasksDialog({ open, onOpenChange }: FailedTasksDialogProps): React.JSX.Element {
  const tasks = useTaskStore((s) => s.tasks);
  const failedTasks = Object.values(tasks)
    .filter((task) => task.status === 'failed')
    .sort((a, b) => (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt) || b.id - a.id);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Failed tasks"
      width="w-[min(540px,calc(100vw-2rem))]"
    >
      {failedTasks.length > 0 ? (
        <ul className="max-h-[55vh] overflow-y-auto">
          {failedTasks.map((task) => <FailedTaskRow key={task.id} task={task} />)}
        </ul>
      ) : <p className="text-sm text-text-muted">No failed tasks.</p>}
      <button
        type="button"
        className="mt-4 rounded border border-border-default px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-primary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus"
        onClick={() => onOpenChange(false)}
      >
        Close
      </button>
    </Dialog>
  );
}
