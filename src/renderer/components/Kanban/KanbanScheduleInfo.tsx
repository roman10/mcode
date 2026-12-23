import type { SessionSchedule } from '@shared/types';
import { formatAbsoluteTime, useRelativeTimeTick } from '../../hooks/useRelativeTime';
import { formatScheduleTime } from '../../utils/session-schedule';
import StatusGlyph from '../Sidebar/StatusGlyph';

interface KanbanScheduleInfoProps {
  schedule: SessionSchedule;
  /** One line only, for a card that is in another column for now. */
  compact?: boolean;
}

/** Everything about the schedule, including the parts the card cuts off or leaves out. */
function describeSchedule({ at, note, prompt, setBy }: SessionSchedule): string {
  return [
    `Scheduled for ${formatAbsoluteTime(at)}, set by ${setBy === 'agent' ? 'agent' : 'you'}`,
    note && `Note: ${note}`,
    prompt ? `Prompt: ${prompt}` : 'Reminder only, no prompt is sent',
  ].filter(Boolean).join('\n\n');
}

/** When a card's session comes back, why it is parked, and who parked it. Full details on hover. */
function KanbanScheduleInfo({ schedule, compact = false }: KanbanScheduleInfoProps): React.JSX.Element {
  useRelativeTimeTick(); // keeps the countdown live
  const when = formatScheduleTime(schedule.at, Date.now());
  const setBy = schedule.setBy === 'agent' ? 'set by agent' : 'set by you';

  return (
    <div
      data-testid="kanban-schedule"
      data-compact={compact ? 'true' : 'false'}
      title={describeSchedule(schedule)}
      className="mt-1 text-xs"
    >
      <time
        dateTime={schedule.at}
        className="flex min-w-0 items-center gap-1.5 font-medium tabular-nums text-status-scheduled"
      >
        {compact && <StatusGlyph kind="scheduled" />}
        <span className="truncate">{when}</span>
      </time>
      {!compact && (
        <>
          {schedule.note && <div className="line-clamp-2 break-words text-text-primary">{schedule.note}</div>}
          <div className="text-text-muted">{schedule.prompt ? setBy : `reminder, ${setBy}`}</div>
        </>
      )}
    </div>
  );
}

export default KanbanScheduleInfo;
