import { create } from 'zustand';
import type { FileReadResult } from '@shared/types';

type TextFile = Extract<FileReadResult, { content: string }>;

interface EditorDocument {
  base: TextFile;
  draft: string;
  saving: boolean;
  conflict: boolean;
  saveError: string | null;
}

export function isDirty(document: EditorDocument): boolean {
  return document.draft !== document.base.content;
}

interface EditorState {
  vimEnabled: boolean;
  documents: ReadonlyMap<string, EditorDocument>;
  openDocument(path: string, file: TextFile): void;
  editDocument(path: string, draft: string): void;
  saveDocument(path: string, cwd: string, filename: string): Promise<boolean>;
  replaceDocument(path: string, previous: EditorDocument, file: TextFile): boolean;
  confirmClose(paths: string[]): boolean;
  setVimEnabled(enabled: boolean): void;
  load(): Promise<void>;
}

export const useEditorStore = create<EditorState>((set, get) => {
  function setDocument(path: string, document: EditorDocument): void {
    set((state) => ({ documents: new Map(state.documents).set(path, document) }));
  }

  return {
    vimEnabled: false,
    documents: new Map(),

    openDocument(path, file) {
      if (!get().documents.has(path)) {
        setDocument(path, { base: file, draft: file.content, saving: false, conflict: false, saveError: null });
      }
    },

    editDocument(path, draft) {
      const document = get().documents.get(path);
      if (document && draft !== document.draft) {
        setDocument(path, { ...document, draft });
      }
    },

    async saveDocument(path, cwd, filename) {
      const document = get().documents.get(path);
      if (!document || document.saving || document.conflict) return false;
      if (!isDirty(document)) return true;

      setDocument(path, { ...document, saving: true, saveError: null });
      try {
        const result = await window.mcode.files.save(cwd, filename, document.draft, document.base.version);
        const current = get().documents.get(path);
        if (!current?.saving) return false;
        if (result.status === 'conflict') {
          setDocument(path, { ...current, saving: false, conflict: true });
          return false;
        }

        const base = { ...document.base, content: document.draft, version: result.version };
        const saved = { ...current, base, saving: false };
        setDocument(path, saved);
        return !isDirty(saved);
      } catch (cause) {
        const current = get().documents.get(path);
        if (!current?.saving) return false;
        const saveError = cause instanceof Error ? cause.message : 'Failed to save file.';
        setDocument(path, { ...current, saving: false, saveError });
        return false;
      }
    },

    replaceDocument(path, previous, file) {
      if (get().documents.get(path) !== previous) return false;
      setDocument(path, { base: file, draft: file.content, saving: false, conflict: false, saveError: null });
      return true;
    },

    confirmClose(paths) {
      const documents = get().documents;
      const openPaths = [...new Set(paths)].filter((path) => documents.has(path));
      if (openPaths.length === 0) return true;
      const openDocuments = openPaths.map((path) => documents.get(path)!);
      if (openDocuments.some((document) => document.saving)) return false;

      const dirtyPaths = openPaths.filter((path) => isDirty(documents.get(path)!));
      if (dirtyPaths.length > 0) {
        const title = dirtyPaths.length === 1
          ? `"${dirtyPaths[0].split('/').pop()}" has unsaved changes.`
          : `${dirtyPaths.length} files have unsaved changes.`;
        if (!window.confirm(`${title} Discard changes and close?`)) return false;
      }

      const remaining = new Map(documents);
      for (const path of openPaths) remaining.delete(path);
      set({ documents: remaining });
      return true;
    },

    setVimEnabled(enabled: boolean): void {
      set({ vimEnabled: enabled });
      window.mcode.preferences.set('editorVimEnabled', String(enabled)).catch(() => {
        set({ vimEnabled: !enabled });
      });
    },

    async load(): Promise<void> {
      const val = await window.mcode.preferences.get('editorVimEnabled');
      if (val !== null) {
        set({ vimEnabled: val === 'true' });
      }
    },
  };
});
