const ZONED_ISO = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const NAIVE_ISO = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;

/**
 * Convert an ISO 8601 time to UTC (`…T…:….sssZ`), so stored times compare
 * correctly as text. The input must say which zone it means: a time without
 * `Z` or an offset is refused rather than guessed at.
 */
export function parseZonedTime(input: string): string {
  const value = input.trim();
  if (NAIVE_ISO.test(value)) {
    throw new Error(`Time "${input}" has no UTC offset. End it with Z or an offset, e.g. 2026-12-24T09:00:00-08:00`);
  }
  const invalid = `Invalid time "${input}". Use ISO 8601 with Z or an offset, e.g. 2026-12-24T09:00:00-08:00`;
  const day = ZONED_ISO.exec(value)?.[1];
  if (!day) throw new Error(invalid);
  // Date rolls an impossible day (30 February) over to the next month.
  const midnight = new Date(`${day}T00:00:00Z`);
  const time = new Date(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  if (isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== day || isNaN(time.getTime())) {
    throw new Error(invalid);
  }
  return time.toISOString();
}
