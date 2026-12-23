import xtermHeadless from '@xterm/headless';
import { DEFAULT_COLS, DEFAULT_ROWS, POLL_TAIL_BYTES } from '../../shared/constants';
import { stripAnsi } from '../../shared/strip-ansi';
import type { IPtyManager } from '../../shared/pty-manager-interface';

const MENU_CURSOR = /[❯›]\s*\d+\./;
const MENU_FOOTER = /(enter|return)\s*to\s*(confirm|select|submit)|esc\s*to\s*cancel/i;

/** The visible lines of the terminal after `data`, and the line that holds its cursor. */
function renderScreen(data: string, cols: number, rows: number): Promise<{ lines: string[]; cursorLine: string }> {
  return new Promise((resolve) => {
    const terminal = new xtermHeadless.Terminal({ cols, rows, scrollback: 0, allowProposedApi: true });
    terminal.write(data, () => {
      const { active } = terminal.buffer;
      const lines = Array.from({ length: rows }, (_, row) =>
        active.getLine(active.baseY + row)?.translateToString(true) ?? '');
      const cursorLine = lines[active.cursorY] ?? '';
      terminal.dispose();
      resolve({ lines, cursorLine });
    });
  });
}

/**
 * Finds menus that the output stream alone cannot tell from dismissed ones.
 *
 * Claude Code draws some menus above its input line and repaints only the cells
 * that change, so the last cursor in the stream is the input line whether the
 * menu is open or gone. When the recent output contains such a menu, the screen
 * is rendered to see if it is still there.
 */
export class ScreenMenuDetector {
  private readonly results = new Map<string, { lastDataAt: number; open: boolean | null }>();

  constructor(private readonly ptyManager: IPtyManager) {}

  /** Null while the screen is being rendered: ask again shortly. */
  isMenuOpen(sessionId: string): boolean | null {
    const recent = stripAnsi(this.ptyManager.getReplayDataTail(sessionId, POLL_TAIL_BYTES));
    if (!MENU_CURSOR.test(recent) || !MENU_FOOTER.test(recent)) {
      this.results.delete(sessionId);
      return false;
    }

    const lastDataAt = this.ptyManager.getLastDataAt(sessionId);
    const known = this.results.get(sessionId);
    if (known?.lastDataAt === lastDataAt) return known.open;

    const result: { lastDataAt: number; open: boolean | null } = { lastDataAt, open: null };
    this.results.set(sessionId, result);
    const info = this.ptyManager.getInfo(sessionId);
    void renderScreen(
      this.ptyManager.getReplayData(sessionId),
      info?.cols ?? DEFAULT_COLS,
      info?.rows ?? DEFAULT_ROWS,
    ).then(({ lines, cursorLine }) => {
      result.open = MENU_CURSOR.test(cursorLine)
        || (lines.some((line) => MENU_CURSOR.test(line)) && lines.some((line) => MENU_FOOTER.test(line)));
    });
    return null;
  }

  clear(): void {
    this.results.clear();
  }
}
