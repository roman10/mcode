import { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useNonTerminalSessionEntries } from '../../stores/session-store';
import type { HookEvent } from '@shared/types';
import { STATUS_COLORS } from '../../utils/status-colors';
import { KNOWN_HOOK_EVENTS } from '@shared/constants';
import SearchableSelect from '../shared/SearchableSelect';
import Tooltip from '../shared/Tooltip';

const MAX_EVENTS = 200;

/** Hook event chips: semantic where the event has a meaning, categorical otherwise. */
const EVENT_COLORS: Record<string, string> = {
  SessionStart: 'bg-success/15 text-success',
  SessionEnd: 'bg-series-grey/15 text-series-grey',
  PreToolUse: 'bg-series-blue/15 text-series-blue',
  PostToolUse: 'bg-series-sky/15 text-series-sky',
  PostToolUseFailure: 'bg-danger/15 text-danger',
  Stop: 'bg-series-teal/15 text-series-teal',
  PermissionRequest: 'bg-status-attention/15 text-status-attention',
  Notification: 'bg-series-purple/15 text-series-purple',
};
const FALLBACK_EVENT_COLOR = 'bg-series-grey/15 text-series-grey';

function formatRelativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const secs = Math.floor(diff / 1000);
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function eventDetail(event: HookEvent): string {
  if (event.toolName) return event.toolName;
  if (event.hookEventName === 'Stop') return 'Turn ended';
  if (event.hookEventName === 'PermissionRequest') return 'Approval needed';
  if (event.hookEventName === 'SessionStart') return 'Started';
  if (event.hookEventName === 'SessionEnd') return 'Ended';
  if (event.hookEventName === 'Notification') return 'Notification';
  return '';
}

function ActivityFeed(): React.JSX.Element {
  const [events, setEvents] = useState<HookEvent[]>([]);
  const [sessionFilter, setSessionFilter] = useState<string>('');
  const [eventTypeFilter, setEventTypeFilter] = useState<string>('');

  const sessionEntries = useNonTerminalSessionEntries();

  // Load historical events on mount
  useEffect(() => {
    window.mcode.hooks.getRecentAll(MAX_EVENTS).then((history) => {
      setEvents(history);
    }).catch(console.error);
  }, []);

  // Subscribe to live events
  useEffect(() => {
    const unsub = window.mcode.hooks.onEvent((event) => {
      setEvents((prev) => [event, ...prev].slice(0, MAX_EVENTS));
    });
    return unsub;
  }, []);

  const sessionOptions = useMemo(
    () =>
      sessionEntries.map((entry) => {
        const sep = entry.indexOf('\u0000');
        return {
          value: entry.slice(0, sep),
          label: entry.slice(sep + 1),
        };
      }),
    [sessionEntries],
  );
  const sessionLabels = useMemo(
    () => new Map(sessionOptions.map((option) => [option.value, option.label])),
    [sessionOptions],
  );

  const handleClearAll = async (): Promise<void> => {
    await window.mcode.hooks.clearAll();
    setEvents([]);
  };

  // Apply filters
  const filtered = events.filter((e) => {
    if (sessionFilter && e.sessionId !== sessionFilter) return false;
    if (eventTypeFilter && e.hookEventName !== eventTypeFilter) return false;
    return true;
  });

  const hasFilters = sessionFilter || eventTypeFilter;

  return (
    <div className="flex flex-col h-full w-full bg-bg-primary">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border-default shrink-0">
        <span className="text-xs text-text-secondary uppercase tracking-wide">Activity</span>
        <div className="flex items-center gap-2">
          <SearchableSelect
            options={sessionOptions}
            value={sessionFilter}
            onChange={setSessionFilter}
            placeholder="All sessions"
          />

          <select
            className="text-xs bg-bg-elevated border border-border-default rounded px-1.5 py-0.5 text-text-secondary"
            value={eventTypeFilter}
            onChange={(e) => setEventTypeFilter(e.target.value)}
          >
            <option value="">All events</option>
            {KNOWN_HOOK_EVENTS.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>

          {hasFilters && (
            <button
              className="text-xs text-text-muted hover:text-text-secondary"
              onClick={() => { setSessionFilter(''); setEventTypeFilter(''); }}
            >
              Clear
            </button>
          )}

          {events.length > 0 && (
            <Tooltip content="Clear all activities" side="bottom">
              <button
                type="button"
                className="w-5 h-5 flex items-center justify-center rounded text-text-muted hover:text-danger hover:bg-bg-elevated transition-colors"
                onClick={handleClearAll}
              >
                <Trash2 size={12} />
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Event list */}
      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="flex items-center justify-center h-full text-text-muted text-sm">
            {events.length === 0 ? 'No events yet' : 'No events match filters'}
          </div>
        ) : (
          filtered.map((event, i) => {
            const colorClass = EVENT_COLORS[event.hookEventName] ?? FALLBACK_EVENT_COLOR;

            return (
              <div
                key={`${event.createdAt}-${i}`}
                className="flex items-start gap-2 px-3 py-1.5 border-b border-border-default/50 hover:bg-bg-secondary/50"
              >
                {/* Timestamp */}
                <span className="text-xs text-text-muted w-12 shrink-0 pt-0.5 text-right">
                  {formatRelativeTime(event.createdAt)}
                </span>

                {/* Session label */}
                <span className="text-xs text-text-secondary truncate w-24 shrink-0 pt-0.5">
                  {sessionLabels.get(event.sessionId) ?? event.sessionId.slice(0, 8)}
                </span>

                {/* Event badge */}
                <span className={`text-xs px-1.5 py-0.5 rounded shrink-0 ${colorClass}`}>
                  {event.hookEventName}
                </span>

                {/* Session status after event */}
                {event.sessionStatus && (
                  <span className={`text-xs shrink-0 pt-0.5 ${STATUS_COLORS[event.sessionStatus]?.text ?? 'text-text-muted'}`}>
                    {event.sessionStatus}
                  </span>
                )}

                {/* Detail */}
                <span className="text-xs text-text-muted truncate flex-1 pt-0.5">
                  {eventDetail(event)}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export default ActivityFeed;
