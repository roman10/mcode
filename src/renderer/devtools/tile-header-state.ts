/**
 * Reads a session tile's rendered header / frame state from the DOM, for the
 * `layout_get_tile_header_state` devtools tool. Reading the DOM (not the
 * stores) is deliberate: it verifies what the user actually sees — the
 * focus ring, needs-you banner, chips and actions — via the data-* hooks
 * TerminalTile / TerminalToolbar / TileAttentionBanner render.
 */
export type TileHeaderState =
  | { sessionId: string; rendered: false }
  | {
      sessionId: string;
      rendered: true;
      /** false while parked display:none behind another tile's maximize overlay. */
      visible: boolean;
      focused: boolean;
      needsYou: boolean;
      /** Tile tone: action (needs you, incl. status waiting) / info / none. */
      attention: string;
      status: string | null;
      /** The Cmd+1-9 number on the header's badge; null when no badge is shown. */
      tileNumber: number | null;
      label: string | null;
      project: string | null;
      /** Activity line text as shown in its title, e.g. "Run pnpm test · done"; null when hidden. */
      activity: string | null;
      /** 'running' | 'done' | 'failed'; null when no activity line. */
      activityState: string | null;
      /** e.g. "Needs you — Permission: Bash"; null when no banner. */
      bannerText: string | null;
      /** Banner offers the plan-mode "Queue response" action. */
      planResponseAction: boolean;
      /** Allow / Deny the banner offers for a held permission request; null when none. */
      permission: TilePermissionState | null;
      /** Brief notice after an answer attempt (e.g. "Answered in terminal"); null when none. */
      permissionNotice: string | null;
      autoCloseChip: boolean;
      /** aria-labels of the header's direct buttons, in order. */
      directActions: string[];
      overflowMenuOpen: boolean;
      /** Labels of the overflow menu's items while it is open. */
      overflowMenuItems: string[];
    };

export interface TilePermissionState {
  requestId: string;
  /** Requests held for the session (the banner acts on the oldest). */
  pendingCount: number;
  allowOffered: boolean;
  /** false during the short inert period after the buttons appear. */
  armed: boolean;
  /** Decision being sent ('allow' | 'deny'); null when idle. */
  sending: string | null;
}

function readPermissionActions(container: HTMLElement | null, moreText: string | null): TilePermissionState | null {
  const actions = container?.querySelector<HTMLElement>('[data-testid="permission-actions"]');
  if (!actions) return null;
  const more = moreText ? Number.parseInt(moreText.replace(/\D/g, ''), 10) : 0;
  return {
    requestId: actions.dataset.requestId ?? '',
    pendingCount: 1 + (Number.isFinite(more) ? more : 0),
    allowOffered: actions.querySelector('[data-testid="permission-allow"]') !== null,
    armed: actions.dataset.armed === 'true',
    sending: actions.dataset.sending ?? null,
  };
}

function isDisplayed(el: Element): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (node instanceof HTMLElement && node.style.display === 'none') return false;
    if (getComputedStyle(node).display === 'none') return false;
  }
  return true;
}

export function readTileHeaderState(sessionId: string, root: Document = document): TileHeaderState {
  const candidates = Array.from(root.querySelectorAll<HTMLElement>('[data-testid="session-tile"]')).filter(
    (el) => el.dataset.sessionId === sessionId,
  );
  // A session can be mounted twice (mosaic tile + Kanban expanded view);
  // report the one on screen.
  const tile = candidates.find(isDisplayed) ?? candidates[0];
  if (!tile) return { sessionId, rendered: false };

  const q = (testId: string): HTMLElement | null => tile.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const header = q('tile-header');
  const banner = q('tile-attention-banner');
  const activity = q('tile-activity');
  const actions = q('tile-actions');
  const tileNumber = q('tile-number');
  const trigger = q('tile-overflow-trigger');
  const menuId = trigger?.getAttribute('aria-controls');
  const menu = menuId ? root.getElementById(menuId) : null;

  return {
    sessionId,
    rendered: true,
    visible: isDisplayed(tile),
    focused: tile.dataset.focused === 'true',
    needsYou: tile.dataset.needsYou === 'true',
    attention: tile.dataset.attention ?? 'none',
    status: header?.dataset.status ?? null,
    tileNumber: tileNumber ? Number(tileNumber.textContent) : null,
    label: q('tile-label')?.textContent ?? null,
    project: q('tile-project')?.textContent ?? null,
    activity: activity?.dataset.activityText ?? null,
    activityState: activity?.dataset.activityState ?? null,
    bannerText: banner?.dataset.bannerText ?? null,
    planResponseAction: q('tile-queue-response') !== null,
    permission: readPermissionActions(banner, q('tile-permission-more')?.textContent ?? null),
    permissionNotice: q('tile-permission-notice')?.textContent ?? null,
    autoCloseChip: q('tile-autoclose-chip') !== null,
    directActions: Array.from(actions?.querySelectorAll('button') ?? [])
      .map((b) => b.getAttribute('aria-label') ?? '')
      .filter(Boolean),
    overflowMenuOpen: trigger?.getAttribute('aria-expanded') === 'true',
    overflowMenuItems: Array.from(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []).map(
      (el) => el.dataset.label ?? el.textContent ?? '',
    ),
  };
}
