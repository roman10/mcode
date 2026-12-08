import { useRef, useState } from 'react';
import type { SessionInfo } from '@shared/types';
import { getProjectName, getProjectOptions } from '../../utils/session-project';
import Dialog from '../shared/Dialog';

const AUTOMATIC = 'automatic';

interface KanbanProjectDialogProps {
  session: SessionInfo;
  projectPaths: string[];
  onClose(): void;
  onRestoreFocus(saved: boolean): void;
}

function KanbanProjectDialog({ session, projectPaths, onClose, onRestoreFocus }: KanbanProjectDialogProps): React.JSX.Element {
  const [choice, setChoice] = useState(session.projectOverride ?? AUTOMATIC);
  const [browsedFolder, setBrowsedFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saved = useRef(false);

  const paths = new Set(projectPaths.filter(Boolean));
  if (session.projectPath) paths.add(session.projectPath);
  if (session.projectOverride) paths.add(session.projectOverride);
  if (browsedFolder) paths.add(browsedFolder);

  const browse = async () => {
    setBusy(true);
    setError('');
    try {
      const folder = await window.mcode.app.selectDirectory();
      if (folder) {
        setBrowsedFolder(folder);
        setChoice(folder);
      }
    } catch {
      setError('Could not open the folder picker.');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await window.mcode.sessions.setProject(session.sessionId, choice === AUTOMATIC ? null : choice);
      saved.current = true;
      onClose();
    } catch {
      setError('Could not change the project. Try again.');
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => { if (!open && !busy) onClose(); }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        onRestoreFocus(saved.current);
      }}
      title="Change project"
    >
      <form onSubmit={(event) => { event.preventDefault(); void save(); }} className="space-y-4">
        <p className="truncate text-sm text-text-secondary" title={session.label}>{session.label}</p>
        <div className="flex items-center gap-2">
          <select
            aria-label="Session project"
            className="min-w-0 flex-1 rounded border border-border-default bg-bg-primary px-2 py-1.5 text-sm"
            value={choice}
            disabled={busy}
            onChange={(event) => setChoice(event.target.value)}
          >
            <option value={AUTOMATIC}>
              {session.projectPath === undefined ? 'Automatic' : `Automatic (${getProjectName(session.projectPath)})`}
            </option>
            <option value="">Unassigned</option>
            {getProjectOptions([...paths]).map(({ path, label }) => (
              <option key={path} value={path} title={path}>{label}</option>
            ))}
          </select>
          <button type="button" disabled={busy} onClick={() => void browse()} className="rounded px-2 py-1.5 text-sm hover:bg-bg-secondary">
            Browse…
          </button>
        </div>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={onClose} className="rounded px-3 py-1.5 text-sm hover:bg-bg-secondary">
            Cancel
          </button>
          <button type="submit" disabled={busy} className="rounded bg-accent/20 px-3 py-1.5 text-sm text-accent hover:bg-accent/30">
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export default KanbanProjectDialog;
