import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';

interface Props {
  options: { path: string | null; label: string }[];
  activeIndex: number;
  activeTabRef: RefObject<HTMLButtonElement | null>;
  panelId: string;
  onSelect(path: string | null): void;
}

function KanbanProjectTabs({ options, activeIndex, activeTabRef, panelId, onSelect }: Props): React.JSX.Element {
  const listRef = useRef<HTMLDivElement>(null);
  const selectAndFocus = useCallback((index: number) => {
    onSelect(options[index].path);
    listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus();
  }, [onSelect, options]);

  useLayoutEffect(() => {
    activeTabRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeIndex, activeTabRef]);

  useEffect(() => {
    const cycle = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || event.key !== 'Tab'
          || !event.ctrlKey || event.metaKey || event.altKey || options.length < 2
          || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const target = event.target;
      if (target instanceof HTMLElement
          && (target.isContentEditable || target.closest('input, textarea, select'))) return;

      event.preventDefault();
      const step = event.shiftKey ? -1 : 1;
      selectAndFocus((activeIndex + step + options.length) % options.length);
    };
    window.addEventListener('keydown', cycle);
    return () => window.removeEventListener('keydown', cycle);
  }, [activeIndex, options.length, selectAndFocus]);

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    let nextIndex: number;
    switch (event.key) {
      case 'Home': nextIndex = 0; break;
      case 'End': nextIndex = options.length - 1; break;
      case 'ArrowLeft': nextIndex = (index - 1 + options.length) % options.length; break;
      case 'ArrowRight': nextIndex = (index + 1) % options.length; break;
      default: return;
    }
    event.preventDefault();
    selectAndFocus(nextIndex);
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label="Kanban projects"
      aria-keyshortcuts="Control+Tab Control+Shift+Tab"
      className="flex min-w-0 flex-1 basis-48 items-center gap-1 overflow-x-auto"
    >
      {options.map(({ path, label }, index) => {
        const selected = index === activeIndex;
        return (
          <button
            key={path ?? 'all'}
            ref={selected ? activeTabRef : undefined}
            id={`${panelId}-tab-${index}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            title={path || label}
            className={`min-w-0 max-w-52 shrink-0 truncate rounded-t border-b-2 px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
              selected
                ? 'border-accent bg-bg-primary text-text-primary'
                : 'border-transparent text-text-secondary hover:bg-bg-primary hover:text-text-primary'
            }`}
            onClick={() => onSelect(path)}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export default KanbanProjectTabs;
