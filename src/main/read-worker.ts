import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { executeQuery, type ReadRequest, type ReadReply } from './read-query-registry';

const db = new Database(workerData.databasePath, { readonly: true, fileMustExist: true });
// Keep range reads and aggregate sorts on the same SQLite settings as the
// primary connection. The default disk-backed temp sort dominates big histories.
db.pragma('cache_size = -65536');
db.pragma('mmap_size = 268435456');
db.pragma('temp_store = MEMORY');
const port = parentPort!;
port.on('message', ({ id, name, args }: ReadRequest) => {
  let response: ReadReply;
  try {
    response = { id, result: executeQuery(db, name, args) };
  } catch (error) {
    response = { id, error: String(error) };
  }
  port.postMessage(response);
});
