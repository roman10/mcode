import { useState } from 'react';
import { useUpdateStore } from '../../stores/update-store';

const ACTION =
  'text-accent hover:underline disabled:cursor-default disabled:text-text-muted disabled:no-underline';

/**
 * Settings footer: app version plus the update state. The gear icon badges
 * while an update is in progress, so Settings shows it with its next action;
 * when idle it offers a manual check (main reports "up to date" or a failure
 * in a native dialog, and a found update arrives through the update store).
 */
function UpdateStatus({ version }: { version: string }): React.JSX.Element {
  const phase = useUpdateStore((s) => s.phase);
  const nextVersion = useUpdateStore((s) => s.version);
  const percent = useUpdateStore((s) => s.percent);
  const [checking, setChecking] = useState(false);

  const check = (): void => {
    setChecking(true);
    window.mcode.app
      .checkForUpdate()
      .catch(() => {})
      .finally(() => setChecking(false));
  };

  let status: React.ReactNode;
  if (phase === 'idle' || !nextVersion) {
    status = (
      <button type="button" className={ACTION} disabled={checking} onClick={check}>
        {checking ? 'Checking…' : 'Check for updates'}
      </button>
    );
  } else if (phase === 'available') {
    status = (
      <>
        <span>Version {nextVersion} is available</span>
        <button type="button" className={ACTION} onClick={() => window.mcode.app.downloadUpdate()}>
          Download
        </button>
      </>
    );
  } else if (phase === 'downloading') {
    status = <span>Downloading {nextVersion}… {percent}%</span>;
  } else if (phase === 'ready') {
    status = (
      <>
        <span>Version {nextVersion} is ready</span>
        <button type="button" className={ACTION} onClick={() => window.mcode.app.installUpdate()}>
          Restart to update
        </button>
      </>
    );
  } else {
    status = (
      <>
        <span>Update failed</span>
        <button type="button" className={ACTION} onClick={() => window.mcode.app.openUpdatePage()}>
          Open releases page
        </button>
      </>
    );
  }

  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-text-muted">
      {version && <span>mcode {version}</span>}
      {version && <span aria-hidden="true">·</span>}
      {status}
    </div>
  );
}

export default UpdateStatus;
