import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ScreenMenuDetector } from '../../../src/main/session/screen-menu';
import type { IPtyManager } from '../../../src/shared/pty-manager-interface';

const recorded = (name: string): string =>
  readFileSync(join(__dirname, '../../fixtures/claude-tui', `${name}.raw`), 'utf8');

function detector(buffer: string) {
  const pty = {
    buffer,
    lastDataAt: 1,
    getReplayData: vi.fn(() => pty.buffer),
    getReplayDataTail: () => pty.buffer,
    getLastDataAt: () => pty.lastDataAt,
    getInfo: () => ({ id: 's', pid: 1, cols: 80, rows: 24 }),
  };
  return { pty, menus: new ScreenMenuDetector(pty as unknown as IPtyManager) };
}

async function settled(menus: ScreenMenuDetector): Promise<boolean> {
  let open = menus.isMenuOpen('s');
  await vi.waitFor(() => {
    open = menus.isMenuOpen('s');
    expect(open).not.toBeNull();
  });
  return open!;
}

describe('ScreenMenuDetector', () => {
  it('sees an open Claude menu that is drawn above the input line', async () => {
    expect(await settled(detector(recorded('menu-above-input-open')).menus)).toBe(true);
  });

  it('sees that the menu was dismissed, although the stream still contains it', async () => {
    const { pty, menus } = detector(recorded('menu-above-input-open'));
    expect(await settled(menus)).toBe(true);
    pty.buffer = recorded('menu-above-input-dismissed');
    pty.lastDataAt = 2;
    expect(menus.isMenuOpen('s')).toBeNull();
    expect(await settled(menus)).toBe(false);
  });

  it('answers at once, without rendering, when no menu was drawn', () => {
    const { pty, menus } = detector('⏺ Done\n❯ ');
    expect(menus.isMenuOpen('s')).toBe(false);
    expect(pty.getReplayData).not.toHaveBeenCalled();
  });
});
