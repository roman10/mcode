import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface MenuItem {
  label: string;
  action: string;
  enabled?: boolean;
  separator?: boolean;
  children?: MenuItem[];
  checked?: boolean;
  shortcut?: string;
  /** Destructive action (kill, delete): rendered in the danger colour. */
  danger?: boolean;
}

interface ContextMenuProps {
  items: MenuItem[];
  position: { x: number; y: number };
  onAction: (action: string) => void;
  onClose: () => void;
  /** Accessible name for the menu (role="menu"). */
  ariaLabel?: string;
  /** DOM id, so a menu button can point at it with aria-controls. */
  id?: string;
  /** Defaults to "context-menu". */
  testId?: string;
  /**
   * Menu-button mode: focus the first enabled item on open and restore focus
   * (to `triggerRef`, else whatever was focused before) on close. Off by
   * default so right-click menus over the terminal don't move focus.
   */
  autoFocus?: boolean;
  /** `position.x` is the menu's left edge (start, default) or right edge (end). */
  align?: 'start' | 'end';
  /**
   * The element that opened the menu. Pointerdown on it is not treated as an
   * outside click, so the trigger can toggle the menu closed itself.
   */
  triggerRef?: React.RefObject<HTMLElement | null>;
}

const ITEM_SELECTOR = '[data-menu-item]:not([disabled])';

function SubMenu({ items, parentRect, onAction }: {
  items: MenuItem[];
  parentRect: DOMRect;
  onAction: (action: string) => void;
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: parentRect.right, y: parentRect.top });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let x = parentRect.right;
    let y = parentRect.top;
    // Flip left if overflowing right edge
    if (x + rect.width > window.innerWidth - 4) {
      x = Math.max(4, parentRect.left - rect.width);
    }
    // Clamp vertically
    if (y + rect.height > window.innerHeight - 4) {
      y = Math.max(4, window.innerHeight - rect.height - 4);
    }
    setPos({ x, y });
  }, [parentRect]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-orientation="vertical"
      className="fixed z-50 min-w-[140px] rounded-md border border-border-default bg-bg-elevated py-1 shadow-lg"
      style={{ left: pos.x, top: pos.y }}
    >
      {items.map((item) => (
        <button
          key={item.action}
          role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
          aria-checked={item.checked === undefined ? undefined : item.checked}
          aria-disabled={item.enabled === false || undefined}
          data-action={item.action}
          disabled={item.enabled === false}
          className="flex w-full cursor-default items-center px-3 py-1.5 text-left text-ui text-text-primary hover:bg-accent/15 disabled:text-text-muted disabled:hover:bg-transparent"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            if (item.enabled !== false) onAction(item.action);
          }}
        >
          <span className="w-5 shrink-0 text-accent">
            {item.checked ? '✓' : ''}
          </span>
          {item.label}
          {item.shortcut && (
            <span className="ml-auto pl-4 text-xs text-text-muted">{item.shortcut}</span>
          )}
        </button>
      ))}
    </div>
  );
}

function ContextMenu({
  items,
  position,
  onAction,
  onClose,
  ariaLabel,
  id,
  testId = 'context-menu',
  autoFocus = false,
  align = 'start',
  triggerRef,
}: ContextMenuProps): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null);
  const [clamped, setClamped] = useState(position);
  const [openSub, setOpenSub] = useState<string | null>(null);
  const [subParentRect, setSubParentRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    const handlePointerDown = (e: PointerEvent): void => {
      const target = e.target as Node;
      if (triggerRef?.current?.contains(target)) return;
      if (menuRef.current && !menuRef.current.contains(target)) {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [onClose, triggerRef]);

  // Menu-button focus management: first item on open, back to the opener on
  // close (Escape, Tab, item activation, outside click).
  useEffect(() => {
    if (!autoFocus) return;
    const restoreTo = triggerRef?.current ?? (document.activeElement as HTMLElement | null);
    menuRef.current?.querySelector<HTMLElement>(ITEM_SELECTOR)?.focus();
    return () => {
      if (restoreTo && restoreTo.isConnected) restoreTo.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/unmount only
  }, []);

  // Clamp menu position to stay within viewport. Layout effect so an
  // end-aligned menu never paints at its unadjusted position first.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - 4;
    const maxY = window.innerHeight - rect.height - 4;
    const left = align === 'end' ? position.x - rect.width : position.x;
    const x = Math.max(4, Math.min(left, maxX));
    const y = Math.max(4, Math.min(position.y, maxY));
    if (x !== clamped.x || y !== clamped.y) {
      setClamped({ x, y });
    }
  }, [position, align]); // eslint-disable-line react-hooks/exhaustive-deps -- clamped is derived from position

  const handleAction = (action: string): void => {
    onAction(action);
    onClose();
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Tab') {
      e.preventDefault();
      onClose();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const enabled = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []);
    if (enabled.length === 0) return;
    e.preventDefault();
    const current = enabled.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = enabled.length - 1;
    else if (e.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % enabled.length;
    else next = current < 0 ? enabled.length - 1 : (current - 1 + enabled.length) % enabled.length;
    enabled[next].focus();
  };

  return createPortal(
    <div
      ref={menuRef}
      id={id}
      role="menu"
      aria-label={ariaLabel}
      aria-orientation="vertical"
      data-testid={testId}
      className="fixed z-50 min-w-[160px] rounded-md border border-border-default bg-bg-elevated py-1 shadow-lg"
      style={{ left: clamped.x, top: clamped.y }}
      onKeyDown={handleMenuKeyDown}
      // Synthetic events bubble through the React tree past the portal; keep
      // a click in the menu's padding from reaching the opener's ancestors
      // (e.g. a tile's pointerdown handler that focuses the terminal).
      onPointerDown={(e) => e.stopPropagation()}
    >
      {items.map((item) =>
        item.separator ? (
          <div key={item.action} role="separator" className="my-1 border-t border-border-default" />
        ) : item.children ? (
          <button
            key={item.action}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={openSub === item.action}
            data-menu-item=""
            className="flex w-full cursor-default items-center justify-between px-3 py-1.5 text-left text-ui text-text-primary hover:bg-accent/15 focus-visible:bg-accent/15 focus-visible:outline-none"
            onPointerEnter={(e) => {
              setOpenSub(item.action);
              setSubParentRect(e.currentTarget.getBoundingClientRect());
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              setOpenSub(item.action);
              setSubParentRect(e.currentTarget.getBoundingClientRect());
            }}
          >
            {item.label}
            <span className="ml-2 text-text-muted">▸</span>
          </button>
        ) : (
          <button
            key={item.action}
            role="menuitem"
            aria-disabled={item.enabled === false || undefined}
            data-action={item.action}
            data-label={item.label}
            data-menu-item=""
            disabled={item.enabled === false}
            className={`flex w-full cursor-default items-center px-3 py-1.5 text-left text-ui hover:bg-accent/15 focus-visible:bg-accent/15 focus-visible:outline-none disabled:text-text-muted disabled:hover:bg-transparent ${item.danger ? 'text-danger' : 'text-text-primary'}`}
            onPointerEnter={() => setOpenSub(null)}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              if (item.enabled !== false) handleAction(item.action);
            }}
          >
            {item.label}
            {item.shortcut && (
              <span className="ml-auto pl-4 text-xs text-text-muted">{item.shortcut}</span>
            )}
          </button>
        ),
      )}
      {openSub &&
        subParentRect &&
        (() => {
          const parentItem = items.find((i) => i.action === openSub);
          if (!parentItem?.children) return null;
          return (
            <SubMenu
              items={parentItem.children}
              parentRect={subParentRect}
              onAction={handleAction}
            />
          );
        })()}
    </div>,
    document.body,
  );
}

export default ContextMenu;
