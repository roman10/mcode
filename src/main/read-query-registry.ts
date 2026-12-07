import type { Database } from 'better-sqlite3';
import { queryPromptHistory } from './trackers/prompt-history';
import { getTokenHeatmap } from './trackers/token-heatmap';

// These queries are shared by the read-only worker and in-memory databases.
const implementations = {
  promptHistory: queryPromptHistory,
  tokenHeatmap: getTokenHeatmap,
};

export type QueryName = keyof typeof implementations;
type QueryArgs<K extends QueryName> =
  Parameters<typeof implementations[K]> extends [Database, ...infer Args] ? Args : never;
export type QueryResult<K extends QueryName> = ReturnType<typeof implementations[K]>;

export interface ReadRequest<K extends QueryName = QueryName> {
  id: number;
  name: K;
  args: QueryArgs<K>;
}
export type ReadReply = { id: number; result: QueryResult<QueryName> } | { id: number; error: string };

const queries: { [K in QueryName]: (db: Database, ...args: QueryArgs<K>) => QueryResult<K> } = implementations;

export function executeQuery<K extends QueryName>(db: Database, name: K, args: QueryArgs<K>): QueryResult<K> {
  return queries[name](db, ...args);
}
