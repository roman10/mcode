import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { X, FileText } from 'lucide-react';
import CodeMirror from '@uiw/react-codemirror';
import { EditorView, keymap } from '@codemirror/view';
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Prec, type Extension } from '@codemirror/state';
import { vim, Vim } from '@replit/codemirror-vim';
import { useLayoutStore } from '../../stores/layout-store';
import { isDirty, useEditorStore } from '../../stores/editor-store';
import { useSettingsStore } from '../../stores/settings-store';
import Tooltip from '../shared/Tooltip';
import TileMaximizeButton from '../Layout/TileMaximizeButton';
import { mcodeEditorExtension, hideCursorExtension, vimPanelTheme } from '../../styles/editor-theme';
import type { FileReadResult } from '@shared/types';

// --- Global ex command routing via WeakMap ---

interface TileHandlers {
  save(): Promise<boolean>;
  close(): void;
}

const viewHandlers = new WeakMap<EditorView, TileHandlers>();

let exCommandsRegistered = false;
function ensureExCommands(): void {
  if (exCommandsRegistered) return;
  exCommandsRegistered = true;

  Vim.defineEx('write', 'w', (cm: { cm6: EditorView }) => {
    const handlers = viewHandlers.get(cm.cm6);
    if (handlers) handlers.save();
  });

  Vim.defineEx('quit', 'q', (cm: { cm6: EditorView }) => {
    const handlers = viewHandlers.get(cm.cm6);
    if (handlers) handlers.close();
  });

  Vim.defineEx('wquit', 'wq', (cm: { cm6: EditorView }) => {
    const handlers = viewHandlers.get(cm.cm6);
    if (handlers) void handlers.save().then((saved) => {
      if (saved) handlers.close();
    });
  });
}

// ---

function fileReadError(result: Exclude<FileReadResult, { content: string }>): string {
  return 'isBinary' in result ? 'Binary file — cannot display.' : 'File too large to display (>1 MB).';
}

interface FileViewerTileProps {
  absolutePath: string;
}

function FileViewerTile({ absolutePath }: FileViewerTileProps): React.JSX.Element {
  const [readError, setReadError] = useState<string | null>(null);
  const [reloadError, setReloadError] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const editor = useEditorStore((state) => state.documents.get(absolutePath));
  const viewMode = useLayoutStore((state) => state.viewMode);
  const [langExtension, setLangExtension] = useState<Extension | null>(null);
  const vimEnabled = useSettingsStore((s) => s.settings.editorVimEnabled);
  const editorViewRef = useRef<EditorView | null>(null);

  const filename = useMemo(() => {
    const lastSlash = absolutePath.lastIndexOf('/');
    return lastSlash >= 0 ? absolutePath.slice(lastSlash + 1) : absolutePath;
  }, [absolutePath]);

  const directory = useMemo(() => {
    const lastSlash = absolutePath.lastIndexOf('/');
    return lastSlash >= 0 ? absolutePath.slice(0, lastSlash) : '';
  }, [absolutePath]);

  const cwd = directory || '/';
  const dirty = editor !== undefined && isDirty(editor);

  useEffect(() => {
    const previous = useEditorStore.getState().documents.get(absolutePath);
    if (previous && (isDirty(previous) || previous.saving || previous.conflict)) return;
    let active = true;
    function stillCurrent(): boolean {
      return active && useEditorStore.getState().documents.get(absolutePath) === previous;
    }
    window.mcode.files.read(cwd, filename).then((result) => {
      if (!stillCurrent()) return;
      if (!('content' in result)) {
        setReadError(fileReadError(result));
      } else if (previous) {
        useEditorStore.getState().replaceDocument(absolutePath, previous, result);
      } else {
        useEditorStore.getState().openDocument(absolutePath, result);
      }
    }).catch((cause: unknown) => {
      if (stillCurrent()) setReadError(cause instanceof Error ? cause.message : 'Failed to read file.');
    });
    return () => { active = false; };
  }, [absolutePath, cwd, filename]);

  // Load language extension dynamically
  useEffect(() => {
    const desc = LanguageDescription.matchFilename(languages, filename);
    if (desc) {
      desc.load().then((lang) => {
        setLangExtension(lang);
      }).catch(() => {
        // Language loading failed — render without highlighting
      });
    }
  }, [filename]);

  const handleClose = useCallback((): void => {
    const layout = useLayoutStore.getState();
    if (layout.viewMode === viewMode) {
      layout.removeFileTile(absolutePath);
      layout.persist();
    }
  }, [absolutePath, viewMode]);

  const handleSave = useCallback((): Promise<boolean> =>
    useEditorStore.getState().saveDocument(absolutePath, cwd, filename),
  [absolutePath, cwd, filename]);

  const handleReload = async (): Promise<void> => {
    if (!editor || !window.confirm(`Discard your draft of "${filename}" and reload the version on disk?`)) return;
    setReloadError(null);
    setReloading(true);
    try {
      const result = await window.mcode.files.read(cwd, filename);
      if (!('content' in result)) {
        setReloadError(fileReadError(result));
      } else if (!useEditorStore.getState().replaceDocument(absolutePath, editor, result)) {
        setReloadError('The draft changed during reload. Your edits are still open.');
      }
    } catch (cause) {
      setReloadError(cause instanceof Error ? cause.message : 'Failed to reload file.');
    } finally {
      setReloading(false);
    }
  };

  // Register view handlers once when the editor is created
  const handleCreateEditor = useCallback((view: EditorView): void => {
    editorViewRef.current = view;
    if (vimEnabled) {
      ensureExCommands();
      viewHandlers.set(view, { save: handleSave, close: handleClose });
    }

    // Scroll to pending line target from search results
    const targetLine = useLayoutStore.getState().consumePendingFileLine(absolutePath);
    if (targetLine) {
      requestAnimationFrame(() => {
        try {
          const lineInfo = view.state.doc.line(Math.min(targetLine, view.state.doc.lines));
          view.dispatch({
            selection: { anchor: lineInfo.from },
            effects: EditorView.scrollIntoView(lineInfo.from, { y: 'center' }),
          });
        } catch {
          // Line out of range — ignore
        }
      });
    }
  }, [vimEnabled, handleSave, handleClose, absolutePath]);

  // Scroll to line when a search result is clicked for an already-open file
  const pendingFileLine = useLayoutStore((s) => s.pendingFileLine);
  useEffect(() => {
    const view = editorViewRef.current;
    if (!view || !pendingFileLine || pendingFileLine.path !== absolutePath) return;
    const targetLine = useLayoutStore.getState().consumePendingFileLine(absolutePath);
    if (!targetLine) return;
    try {
      const lineInfo = view.state.doc.line(Math.min(targetLine, view.state.doc.lines));
      view.dispatch({
        selection: { anchor: lineInfo.from },
        effects: EditorView.scrollIntoView(lineInfo.from, { y: 'center' }),
      });
    } catch {
      // Line out of range — ignore
    }
  }, [pendingFileLine, absolutePath]);

  // Sync WeakMap when vimEnabled changes (handlers are stable so this rarely fires)
  useEffect(() => {
    const view = editorViewRef.current;
    if (view && vimEnabled) {
      ensureExCommands();
      viewHandlers.set(view, { save: handleSave, close: handleClose });
    }
    return () => {
      if (view) viewHandlers.delete(view);
    };
  }, [vimEnabled, handleSave, handleClose]);

  const handleChange = useCallback((value: string): void => {
    useEditorStore.getState().editDocument(absolutePath, value);
  }, [absolutePath]);

  const extensions = useMemo(() => {
    const exts: Extension[] = [];
    if (vimEnabled) {
      exts.push(vim({ status: true }));
      exts.push(vimPanelTheme);
      exts.push(Prec.highest(keymap.of([{
        key: 'Mod-s',
        run: () => { void handleSave(); return true; },
      }])));
    }
    exts.push(EditorView.lineWrapping);
    exts.push(...mcodeEditorExtension);
    if (!vimEnabled) {
      exts.push(hideCursorExtension);
    }
    if (langExtension) exts.push(langExtension);
    return exts;
  }, [handleSave, langExtension, vimEnabled]);

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="flex items-center h-8 px-3 bg-bg-secondary border-b border-border-default shrink-0 [-webkit-app-region:no-drag]">
        <FileText size={14} className="text-text-muted shrink-0 mr-2" />
        <span className="text-xs text-text-primary font-medium truncate">
          {filename}
        </span>
        {dirty && (
          <span className="w-2 h-2 rounded-full bg-accent shrink-0 ml-1.5" title="Unsaved changes" />
        )}
        {editor?.saving && <span className="ml-2 shrink-0 text-xs text-text-muted">Saving…</span>}
        <span className="text-xs text-text-muted ml-2 truncate flex-1" title={absolutePath}>
          {directory}
        </span>
        <div className="flex items-center gap-1 ml-2">
          {vimEnabled && (
            <button
              type="button"
              className="rounded px-1.5 text-xs text-text-secondary hover:text-text-primary disabled:opacity-50"
              disabled={!dirty || editor?.saving || editor?.conflict}
              onClick={() => void handleSave()}
            >
              Save
            </button>
          )}
          <TileMaximizeButton className="text-text-muted hover:text-text-primary text-xs px-1 transition-colors" />
          <Tooltip content="Close file (⌘W)" side="bottom">
            <button
              aria-label="Close file"
              className="text-text-muted hover:text-text-primary text-xs px-1 transition-colors"
              disabled={editor?.saving}
              onClick={handleClose}
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          </Tooltip>
        </div>
      </div>

      {editor?.conflict && (
        <div role="alert" className="shrink-0 border-b border-border-default bg-bg-secondary p-2 text-xs">
          <p className="text-warning">The file changed on disk. Your draft is still open.</p>
          <div className="mt-1 flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded border border-border-default px-2 py-1 hover:bg-bg-elevated"
              onClick={() => {
                void navigator.clipboard.writeText(editor.draft)
                  .then(() => setReloadError(null))
                  .catch(() => setReloadError('Could not copy the draft. You can select and copy it in the editor.'));
              }}
            >
              Copy draft
            </button>
            <button
              type="button"
              className="rounded border border-border-default px-2 py-1 hover:bg-bg-elevated disabled:opacity-50"
              disabled={reloading}
              onClick={() => void handleReload()}
            >
              Reload from disk
            </button>
          </div>
          {reloadError && <p className="mt-1 break-words text-danger">{reloadError}</p>}
        </div>
      )}
      {editor?.saveError && (
        <div role="alert" className="shrink-0 break-words border-b border-border-default p-2 text-xs text-danger">
          {editor.saveError}
        </div>
      )}

      {editor && readError && !dirty && (
        <p role="alert" className="shrink-0 break-words border-b border-border-default p-2 text-xs text-danger">
          Could not refresh from disk. Showing the last opened content. {readError}
        </p>
      )}

      {/* Content area */}
      <div className="flex-1 min-h-0 overflow-hidden bg-bg-primary">
        {!editor && !readError && (
          <div className="flex items-center justify-center h-full">
            <span className="text-sm text-text-muted">Loading...</span>
          </div>
        )}
        {!editor && readError && (
          <div className="flex items-center justify-center h-full">
            <span className="text-sm text-text-muted">{readError}</span>
          </div>
        )}
        {editor && (
          <CodeMirror
            value={editor.draft}
            theme="none"
            extensions={extensions}
            readOnly={!vimEnabled}
            editable={vimEnabled}
            onChange={vimEnabled ? handleChange : undefined}
            onCreateEditor={handleCreateEditor}
            basicSetup={{
              lineNumbers: true,
              highlightActiveLineGutter: vimEnabled,
              highlightActiveLine: vimEnabled,
              foldGutter: true,
              bracketMatching: true,
              closeBrackets: false,
              autocompletion: false,
              highlightSelectionMatches: true,
            }}
            className="h-full text-ui [&_.cm-editor]:h-full"
          />
        )}
      </div>
    </div>
  );
}

export default FileViewerTile;
