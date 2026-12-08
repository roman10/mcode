import { useEffect, useState } from 'react';

/**
 * False for `delayMs` after `key` first renders (and again whenever `key`
 * changes), then true. Used to keep freshly appeared buttons inert so a
 * layout shift can't put one under a click that was already on its way.
 */
export function useArmedAfter(key: string, delayMs: number): boolean {
  const [armedKey, setArmedKey] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setArmedKey(key), delayMs);
    return () => window.clearTimeout(timer);
  }, [key, delayMs]);

  return armedKey === key;
}
