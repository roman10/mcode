import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { getDb } from './db';
import { executeQuery, type QueryName, type QueryResult, type ReadRequest, type ReadReply } from './read-query-registry';

interface PendingRead {
  resolve(result: QueryResult<QueryName>): void;
  reject(error: Error): void;
}

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, PendingRead>();

function getReader(databasePath: string): Worker {
  if (worker) return worker;
  const reader = new Worker(join(__dirname, 'read-worker.js'), { workerData: { databasePath } });
  worker = reader;

  const fail = (error: Error): void => {
    if (worker !== reader) return;
    worker = undefined;
    for (const read of pending.values()) read.reject(error);
    pending.clear();
  };
  reader.on('error', fail);
  reader.on('exit', (code) => fail(new Error(`Database reader exited (${code})`)));
  reader.on('message', (reply: ReadReply) => {
    const read = pending.get(reply.id);
    if (!read) return;
    pending.delete(reply.id);
    if ('error' in reply) read.reject(new Error(reply.error));
    else read.resolve(reply.result);
  });
  reader.unref();
  return reader;
}

export async function readQuery<K extends QueryName>(name: K, ...args: ReadRequest<K>['args']): Promise<QueryResult<K>> {
  const db = getDb();
  if (db.memory) return executeQuery(db, name, args);

  const reader = getReader(db.name);
  const request: ReadRequest<K> = { id: ++nextId, name, args };
  return new Promise((resolve, reject) => {
    pending.set(request.id, { resolve: (result) => resolve(result as QueryResult<K>), reject });
    try {
      reader.postMessage(request);
    } catch (error) {
      pending.delete(request.id);
      reject(error);
    }
  });
}
