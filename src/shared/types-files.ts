// --- Files ---

export interface FileListResult {
  files: string[];
  dirs: string[];
  isGitRepo: boolean;
}

export type FileReadResult =
  | { content: string; language: string; version: string }
  | { isBinary: true }
  | { isTooLarge: true };

export type FileSaveResult =
  | { status: 'saved'; version: string }
  | { status: 'conflict' };
