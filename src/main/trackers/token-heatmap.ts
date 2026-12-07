import type Database from 'better-sqlite3';
import type { TokenHeatmapEntry } from '../../shared/types';
import { estimateCostUsd } from './token-cost';
import { enumerateDates } from './date-utils';

interface HeatmapModelRow {
  date: string;
  model: string;
  is_fast_mode: number;
  input_tokens: number;
  output_tokens: number;
  cache_write_5m_tokens: number;
  cache_write_1h_tokens: number;
  cache_read_tokens: number;
  message_count: number;
}

export function getTokenHeatmap(
  db: Database.Database,
  startDateStr: string,
  endDateStr: string,
  provider?: string,
  fillEmptyDays = true,
): TokenHeatmapEntry[] {
  const filter = provider ? ' AND provider = ?' : '';

  // Single query: per-day, per-model, per-is_fast_mode rollup. Avoids the
  // previous N+1 (one model-breakdown query per day) so multi-year ranges
  // are feasible.
  const rows = db.prepare(`
    SELECT date, model, is_fast_mode,
           COALESCE(SUM(input_tokens), 0) as input_tokens,
           COALESCE(SUM(output_tokens), 0) as output_tokens,
           COALESCE(SUM(cache_write_5m_tokens), 0) as cache_write_5m_tokens,
           COALESCE(SUM(cache_write_1h_tokens), 0) as cache_write_1h_tokens,
           COALESCE(SUM(cache_read_tokens), 0) as cache_read_tokens,
           COUNT(*) as message_count
    FROM token_usage
    WHERE date BETWEEN ? AND ?${filter}
    GROUP BY date, model, is_fast_mode
  `).all(startDateStr, endDateStr, ...(provider ? [provider] : [])) as HeatmapModelRow[];

  // Aggregate per-date in JS using existing cost helpers.
  const byDate = new Map<string, TokenHeatmapEntry>();
  for (const r of rows) {
    const cost = estimateCostUsd(
      r.model, r.input_tokens, r.output_tokens, r.cache_write_5m_tokens,
      r.cache_write_1h_tokens, r.cache_read_tokens, r.is_fast_mode === 1,
    );
    const existing = byDate.get(r.date);
    const inputAll = r.input_tokens + r.cache_write_5m_tokens + r.cache_write_1h_tokens + r.cache_read_tokens;
    if (existing) {
      existing.inputTokens += inputAll;
      existing.outputTokens += r.output_tokens;
      existing.estimatedCostUsd += cost;
      existing.messageCount += r.message_count;
    } else {
      byDate.set(r.date, {
        date: r.date,
        inputTokens: inputAll,
        outputTokens: r.output_tokens,
        estimatedCostUsd: cost,
        messageCount: r.message_count,
      });
    }
  }

  if (!fillEmptyDays) {
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  }

  return enumerateDates(startDateStr, endDateStr).map((date) =>
    byDate.get(date) ?? {
      date,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      messageCount: 0,
    },
  );
}
