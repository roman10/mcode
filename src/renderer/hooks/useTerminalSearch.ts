import { useCallback, useRef, useState } from 'react';
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search';
import type { Terminal } from '@xterm/xterm';
import { darkTheme, theme } from '../styles/theme';

export const TERMINAL_SEARCH_RESULT_LIMIT = 1_000;

const searchOptions: ISearchOptions = {
  decorations: {
    matchBorder: theme.text.muted,
    matchOverviewRuler: theme.text.muted,
    activeMatchBackground: darkTheme.selectionBackground,
    activeMatchBorder: theme.accent,
    activeMatchColorOverviewRuler: theme.accent,
  },
};

interface SearchResults {
  resultIndex: number;
  resultCount: number;
}

const EMPTY_RESULTS: SearchResults = { resultIndex: -1, resultCount: 0 };

export interface UseTerminalSearchReturn {
  attach(term: Terminal): () => void;
  isOpen: boolean;
  open(): void;
  close(): void;
  findNext(query: string): void;
  findPrevious(query: string): void;
  resultIndex: number;
  resultCount: number;
}

export function useTerminalSearch(): UseTerminalSearchReturn {
  const addonRef = useRef<SearchAddon | null>(null);
  const queryRef = useRef('');
  const [isOpen, setIsOpen] = useState(false);
  const [results, setResults] = useState<SearchResults>(EMPTY_RESULTS);

  const attach = useCallback((term: Terminal) => {
    const addon = new SearchAddon({ highlightLimit: TERMINAL_SEARCH_RESULT_LIMIT });
    term.loadAddon(addon);
    addonRef.current = addon;
    const listener = addon.onDidChangeResults((event) => {
      if (queryRef.current) setResults(event);
    });
    return () => {
      listener.dispose();
      if (addonRef.current === addon) {
        addonRef.current = null;
        queryRef.current = '';
        setIsOpen(false);
        setResults(EMPTY_RESULTS);
      }
    };
  }, []);

  const open = useCallback(() => setIsOpen(true), []);

  const reset = useCallback(() => {
    if (queryRef.current) {
      queryRef.current = '';
      // An empty search clears both the add-on's decorations and xterm's selection.
      addonRef.current?.findNext('');
    }
    setResults(EMPTY_RESULTS);
  }, []);

  const close = useCallback(() => {
    reset();
    setIsOpen(false);
  }, [reset]);

  const findNext = useCallback((query: string) => {
    if (query) {
      queryRef.current = query;
      addonRef.current?.findNext(query, searchOptions);
    } else {
      reset();
    }
  }, [reset]);

  const findPrevious = useCallback((query: string) => {
    if (query) {
      queryRef.current = query;
      addonRef.current?.findPrevious(query, searchOptions);
    } else {
      reset();
    }
  }, [reset]);

  return {
    attach,
    isOpen,
    open,
    close,
    findNext,
    findPrevious,
    resultIndex: results.resultIndex,
    resultCount: results.resultCount,
  };
}
