export type StatusTone = 'ok' | 'idle' | 'warn' | 'error';

const DOT: Record<StatusTone, string> = {
  ok: 'bg-status-ready',
  idle: 'bg-status-ended',
  warn: 'bg-status-attention',
  error: 'bg-danger',
};

interface StatusChipProps {
  tone: StatusTone;
  children: React.ReactNode;
}

function StatusChip({ tone, children }: StatusChipProps): React.JSX.Element {
  return (
    <span
      role="status"
      className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-border-default bg-bg-secondary px-2 py-px text-caption text-text-secondary"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${DOT[tone]}`} aria-hidden />
      {children}
    </span>
  );
}

export default StatusChip;
