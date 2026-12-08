import type { SessionType } from '@shared/types';
import { useAccountsStore } from '../../stores/accounts-store';
import Tooltip from './Tooltip';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function getInitials(name: string): string {
  return name.trim()
    .split(/\s+/, 2)
    .map((word) => (graphemes.segment(word).containing(0)?.segment ?? '').toUpperCase())
    .join('');
}

interface AccountPillProps {
  accountId: string;
  sessionType: SessionType;
}

function AccountPill({ accountId, sessionType }: AccountPillProps): React.JSX.Element | null {
  const account = useAccountsStore((s) =>
    s.accounts.find((a) => a.accountId === accountId),
  );
  if (!account || account.isDefault) return null;

  const { name } = account;
  const identity = account.providers?.[sessionType]?.identity;
  const tooltipContent = identity ? `${name} (${identity})` : name;
  return (
    <Tooltip content={tooltipContent} side="bottom">
      <span
        role="img"
        aria-label={`Account: ${name}`}
        tabIndex={0}
        className="text-[10px] leading-tight px-1 py-px rounded bg-bg-primary text-text-muted shrink-0 ml-1 cursor-default select-none focus-visible:outline focus-visible:outline-border-focus"
      >
        {getInitials(name)}
      </span>
    </Tooltip>
  );
}

export default AccountPill;
