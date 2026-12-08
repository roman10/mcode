import { mkdtemp, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileLister } from '../../../src/main/file-lister';

describe('checked editor saves', () => {
  const name = 'notes.txt';
  const files = new FileLister();
  let cwd: string;
  let path: string;

  async function openFile(content: string): Promise<string> {
    await writeFile(path, content);
    const opened = await files.readFile(cwd, name);
    if (!('content' in opened)) throw new Error('Test fixture must be a text file.');
    return opened.version;
  }

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'mcode-editor-'));
    path = join(cwd, name);
  });

  afterEach(async () => {
    await rm(cwd, { force: true, recursive: true });
  });

  it('saves empty files, accepts the returned version, and truncates shorter writes', async () => {
    const version = await openFile('');
    const saved = await files.saveFile(cwd, name, 'longer draft', version);
    if (saved.status !== 'saved') throw new Error('Expected the first save to succeed.');
    expect(await files.saveFile(cwd, name, 'é', saved.version)).toMatchObject({ status: 'saved' });
    expect(await readFile(path, 'utf8')).toBe('é');
  });

  it('keeps edits written by another process after the editor opened the file', async () => {
    const version = await openFile('original');
    await writeFile(path, 'agent edit');
    expect(await files.saveFile(cwd, name, 'my draft', version)).toEqual({ status: 'conflict' });
    expect(await readFile(path, 'utf8')).toBe('agent edit');
  });

  it('does not recreate removed files or replace new files with the same name', async () => {
    const version = await openFile('original');
    await unlink(path);
    expect(await files.saveFile(cwd, name, 'my draft', version)).toEqual({ status: 'conflict' });
    await expect(readFile(path, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    const replacement = join(cwd, 'replacement');
    await writeFile(replacement, 'agent replacement');
    await rename(replacement, path);
    expect(await files.saveFile(cwd, name, 'my draft', version)).toEqual({ status: 'conflict' });
    expect(await readFile(path, 'utf8')).toBe('agent replacement');
  });

  it('serializes saves to the same path so only one draft can use the original version', async () => {
    const version = await openFile('original');
    const [first, second] = await Promise.all([
      files.saveFile(cwd, name, 'first draft', version),
      files.saveFile(cwd, name, 'second draft', version),
    ]);
    expect(first.status).toBe('saved');
    expect(second).toEqual({ status: 'conflict' });
    expect(await readFile(path, 'utf8')).toBe('first draft');
  });
});
