import { USER_CHOICE_MENU_REASON } from '@shared/constants';
import type { SessionInfo } from '@shared/types';
import { DAY_NAMES, MONTH_NAMES } from '../hooks/useRelativeTime';

const MINUTE_MS = 60_000;

const pad = (n: number): string => String(n).padStart(2, '0');

/** Local midnight `days` after `date`. Uses calendar fields, so DST days (23h / 25h) are safe. */
function startOfDay(date: Date, days = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function formatDay(then: Date, now: Date): string {
  const day = startOfDay(then).getTime();
  if (day === startOfDay(now).getTime()) return 'Today';
  if (day === startOfDay(now, 1).getTime()) return 'Tomorrow';
  const date = `${DAY_NAMES[then.getDay()]} ${then.getDate()} ${MONTH_NAMES[then.getMonth()]}`;
  return then.getFullYear() === now.getFullYear() ? date : `${date} ${then.getFullYear()}`;
}

/** "in 1h 40m" / "in 4d 16h" (two largest units), or "due now" once the time has come. */
function formatCountdown(remainingMs: number): string {
  if (remainingMs <= 0) return 'due now';
  // Round up, so a schedule one hour ahead does not read "in 59m" a second later.
  const minutes = Math.ceil(remainingMs / MINUTE_MS);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const units: [number, string][] = days > 0
    ? [[days, 'd'], [hours % 24, 'h']]
    : [[hours, 'h'], [minutes % 60, 'm']];
  return `in ${units.filter(([n]) => n > 0).map(([n, unit]) => `${n}${unit}`).join(' ')}`;
}

/** Local time and countdown: "Today 18:00 · in 1h 40m", "Mon 28 Dec 08:30 · in 4d 16h". */
export function formatScheduleTime(iso: string, nowMs: number): string {
  const then = new Date(iso);
  if (isNaN(then.getTime())) return '';
  const time = `${pad(then.getHours())}:${pad(then.getMinutes())}`;
  return `${formatDay(then, new Date(nowMs))} ${time} · ${formatCountdown(then.getTime() - nowMs)}`;
}

export interface SchedulePreset {
  id: 'hour' | 'tonight' | 'tomorrow' | 'next-monday';
  label: string;
  at: Date;
}

/** Quick choices, in local time. "Today 18:00" is offered only while it is still ahead. */
export function getSchedulePresets(now: Date): SchedulePreset[] {
  const at = (days: number, hour: number): Date =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour);
  const tonight = at(0, 18);
  // Always a later day: on a Monday this is Monday next week.
  const daysToMonday = (8 - now.getDay()) % 7 || 7;
  return [
    // Whole minutes, because that is all the date input can hold.
    { id: 'hour', label: 'In 1 hour', at: new Date(Math.floor(now.getTime() / MINUTE_MS + 60) * MINUTE_MS) },
    ...(tonight > now ? [{ id: 'tonight' as const, label: 'Today 18:00', at: tonight }] : []),
    { id: 'tomorrow', label: 'Tomorrow 09:00', at: at(1, 9) },
    { id: 'next-monday', label: 'Next Monday 09:00', at: at(daysToMonday, 9) },
  ];
}

/** Value for `<input type="datetime-local">`: local wall-clock time without an offset. */
export function toLocalInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * UTC ISO string for a `datetime-local` value, or null when it is empty or
 * unreadable. A date-time without an offset is parsed as local time, with the
 * offset in force at that date, so times beyond a DST change come out right.
 */
export function localInputToIso(value: string): string | null {
  const date = new Date(value);
  return isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Whether the schedule form is offered. A session at a permission prompt or a
 * choice menu needs its answer first: a prompt sent there would land in the menu.
 */
export function canScheduleSession(
  session: Pick<SessionInfo, 'status' | 'attentionReason'>,
  hasPendingPermission: boolean,
): boolean {
  return !hasPendingPermission
    && session.status !== 'waiting'
    && session.attentionReason !== USER_CHOICE_MENU_REASON;
}
