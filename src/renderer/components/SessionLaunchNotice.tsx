import { useEffect, useRef, useState } from 'react';
import { terminalRegistry } from '../devtools/terminal-registry';
import { useSessionStore } from '../stores/session-store';
import { openAttentionSession } from '../utils/session-actions';

// Mount after the dialog closes, when Radix has released its focus trap.
// A successful create is irreversible here. Recovery only opens the same ID.
export default function SessionLaunchNotice({ sessionId, onDismiss }: {
  sessionId: string;
  onDismiss: () => void;
}): React.JSX.Element | null {
  const [missing, setMissing] = useState(false);
  const current = useSessionStore(s => s.sessions[sessionId]);

  const ended = current?.status === 'ended';
  const hasSession = !!current;
  const wasStored = useRef(false);
  useEffect(() => {
    if (hasSession) {
      wasStored.current = true;
    } else if (wasStored.current) {
      // Deleted since: there is nothing left to open.
      onDismiss();
      return;
    }
    if (missing && !hasSession) return;
    const started = performance.now();
    const timer = window.setInterval(() => {
      const terminal = terminalRegistry.get(sessionId);
      const element = ended
        ? document.querySelector(`[data-testid="session-tile"][data-session-id="${sessionId}"]`)
        : terminal?.element;
      const rect = element?.getBoundingClientRect();
      if (rect && rect.width && rect.height && rect.bottom > 0 && rect.right > 0 &&
          rect.top < window.innerHeight && rect.left < window.innerWidth) {
        if (!missing && document.activeElement === document.body) terminal?.focus();
        window.mcode.sessions.launchEvent(ended ? 'ended-visible' : 'terminal-visible', sessionId);
        onDismiss();
      } else if (!missing && performance.now() - started >= 1500) {
        window.mcode.sessions.launchEvent('terminal-missing', sessionId);
        setMissing(true);
      }
    }, missing ? 750 : 100);
    return () => window.clearInterval(timer);
  }, [sessionId, missing, onDismiss, ended, hasSession]);

  if (!missing) return null;
  const reopen = async (): Promise<void> => {
    window.mcode.sessions.launchEvent('reopen', sessionId);
    try {
      const target = current ?? await window.mcode.sessions.get(sessionId);
      if (!target) {
        onDismiss();
        return;
      }
      if (!current) useSessionStore.getState().addSession(target);
      openAttentionSession(target);
      setMissing(false);
    } catch {
      window.mcode.sessions.launchEvent('layout-error', sessionId);
    }
  };
  return (
    <div role="alert" className="fixed bottom-10 right-4 z-50 flex items-center gap-3 rounded border border-border-default bg-bg-elevated p-3 text-sm text-text-primary shadow-lg">
      <span>{current?.status === 'ended' ? 'Session ended during startup.' : 'Session created. Terminal isn’t visible.'}</span>
      <button className="text-accent" onClick={reopen}>Open session</button>
      <button onClick={onDismiss}>Dismiss</button>
    </div>
  );
}
