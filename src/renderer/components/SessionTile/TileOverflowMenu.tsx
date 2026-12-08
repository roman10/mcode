import { useCallback, useRef, useState } from 'react';
import { Ellipsis } from 'lucide-react';
import ContextMenu, { type MenuItem } from '../shared/ContextMenu';
import Tooltip from '../shared/Tooltip';

interface TileOverflowMenuProps {
  /** Used for the menu's DOM id (aria-controls) and the devtools reader. */
  sessionId: string;
  items: MenuItem[];
  onAction(action: string): void;
  buttonClassName: string;
}

export const TILE_OVERFLOW_MENU_LABEL = 'More actions';

export function tileOverflowMenuId(sessionId: string): string {
  return `tile-overflow-menu-${sessionId}`;
}

/**
 * "More" menu button for a tile header: the shared ContextMenu in menu-button
 * mode (role=menu, focus moves to the first item, arrows / Home / End,
 * Escape or Tab closes and focus returns to this button).
 */
function TileOverflowMenu({ sessionId, items, onAction, buttonClassName }: TileOverflowMenuProps): React.JSX.Element {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const open = anchor !== null;
  const menuId = tileOverflowMenuId(sessionId);

  const openMenu = (): void => {
    const rect = triggerRef.current?.getBoundingClientRect();
    setAnchor({ x: rect?.right ?? 0, y: (rect?.bottom ?? 0) + 4 });
  };
  const close = useCallback(() => setAnchor(null), []);

  return (
    <>
      <Tooltip content={TILE_OVERFLOW_MENU_LABEL} side="bottom">
        <button
          ref={triggerRef}
          aria-label={TILE_OVERFLOW_MENU_LABEL}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          data-testid="tile-overflow-trigger"
          className={buttonClassName}
          onClick={() => (open ? close() : openMenu())}
          onKeyDown={(e) => {
            if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault();
              openMenu();
            }
          }}
        >
          <Ellipsis size={14} strokeWidth={1.5} />
        </button>
      </Tooltip>
      {anchor && (
        <ContextMenu
          id={menuId}
          testId="tile-overflow-menu"
          ariaLabel={TILE_OVERFLOW_MENU_LABEL}
          items={items}
          position={anchor}
          align="end"
          autoFocus
          triggerRef={triggerRef}
          onAction={onAction}
          onClose={close}
        />
      )}
    </>
  );
}

export default TileOverflowMenu;
