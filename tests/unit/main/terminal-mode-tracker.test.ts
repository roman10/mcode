import { describe, it, expect } from 'vitest';
import { TerminalModeTracker } from '../../../src/main/pty/terminal-mode-tracker';

const b = (s: string): Buffer => Buffer.from(s, 'utf8');

function feedAll(...chunks: string[]): TerminalModeTracker {
  const t = new TerminalModeTracker();
  for (const c of chunks) t.feed(b(c));
  return t;
}

describe('TerminalModeTracker', () => {
  it('starts in the default state', () => {
    expect(new TerminalModeTracker().snapshot()).toEqual({
      altScreen: 0,
      appCursorKeys: false,
      cursorHidden: false,
      mouseProtocol: 0,
      mouseEncoding: 0,
      focusReporting: false,
      bracketedPaste: false,
    });
  });

  it('tracks the Claude Code fullscreen startup modes', () => {
    const t = feedAll(
      'hello\x1b[?1049h\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h\x1b[?1004h\x1b[?2004h\x1b[?2031h\x1b[?25l\x1b[?1h world',
    );
    expect(t.snapshot()).toEqual({
      altScreen: 1049,
      appCursorKeys: true,
      cursorHidden: true,
      mouseProtocol: 1003,
      mouseEncoding: 1006,
      focusReporting: true,
      bracketedPaste: true,
    });
  });

  it('parses multi-param sequences', () => {
    const s = feedAll('\x1b[?1000;1006;2004h').snapshot();
    expect(s.mouseProtocol).toBe(1000);
    expect(s.mouseEncoding).toBe(1006);
    expect(s.bracketedPaste).toBe(true);
  });

  it('applies set then reset', () => {
    const t = feedAll('\x1b[?1049h\x1b[?1000;1006h', 'text', '\x1b[?1000l\x1b[?1049l\x1b[?1006l');
    expect(t.snapshot()).toEqual(new TerminalModeTracker().snapshot());
  });

  it('resetting any mouse protocol turns tracking off (xterm semantics)', () => {
    expect(feedAll('\x1b[?1003h\x1b[?1000l').snapshot().mouseProtocol).toBe(0);
  });

  it('handles sequences split across chunks at every byte', () => {
    const seq = 'ab\x1b[?1049;1003h\x1b[?1006hcd';
    for (let cut = 0; cut <= seq.length; cut++) {
      const s = feedAll(seq.slice(0, cut), seq.slice(cut)).snapshot();
      expect(s.altScreen, `cut=${cut}`).toBe(1049);
      expect(s.mouseProtocol, `cut=${cut}`).toBe(1003);
      expect(s.mouseEncoding, `cut=${cut}`).toBe(1006);
    }
  });

  it('handles a sequence fed one byte at a time', () => {
    const t = new TerminalModeTracker();
    for (const ch of '\x1b[?1004h') t.feed(b(ch));
    expect(t.snapshot().focusReporting).toBe(true);
    expect(t.hasPending()).toBe(false);
  });

  it('reports pending only while a candidate is incomplete', () => {
    const t = new TerminalModeTracker();
    t.feed(b('x\x1b[?10'));
    expect(t.hasPending()).toBe(true);
    t.feed(b('49h'));
    expect(t.hasPending()).toBe(false);
    expect(t.snapshot().altScreen).toBe(1049);
  });

  it('RIS (ESC c) resets all modes, also when split', () => {
    const t = feedAll('\x1b[?1049h\x1b[?1003h\x1b', 'c');
    expect(t.snapshot()).toEqual(new TerminalModeTracker().snapshot());
  });

  it('ignores non-mode CSI sequences and other private finals', () => {
    const s = feedAll('\x1b[1049h\x1b[?1049$p\x1b[2J\x1b]0;title\x07\x1b[?2004h').snapshot();
    expect(s.altScreen).toBe(0);
    expect(s.bracketedPaste).toBe(true);
  });

  it('ignores untracked private modes', () => {
    expect(feedAll('\x1b[?2031h\x1b[?7l').snapshot()).toEqual(new TerminalModeTracker().snapshot());
  });

  it('abandons an over-long candidate instead of buffering it', () => {
    const t = feedAll('\x1b[?' + '1'.repeat(200));
    expect(t.hasPending()).toBe(false);
    t.feed(b('\x1b[?1004h'));
    expect(t.snapshot().focusReporting).toBe(true);
  });

  it('clone is independent', () => {
    const t = feedAll('\x1b[?10');
    const c = t.clone();
    c.feed(b('49h'));
    expect(c.snapshot().altScreen).toBe(1049);
    expect(t.snapshot().altScreen).toBe(0);
    t.feed(b('00h'));
    expect(t.snapshot().mouseProtocol).toBe(1000);
  });

  describe('preamble', () => {
    it('emits alt screen first, then the remaining modes', () => {
      const p = feedAll('\x1b[?1006h\x1b[?1003h\x1b[?1004h\x1b[?1049h').preamble();
      expect(p.startsWith('\x1b[?1049h')).toBe(true);
      expect(p).toContain('\x1b[?1003h');
      expect(p).toContain('\x1b[?1006h');
      expect(p).toContain('\x1b[?1004h');
      expect(p).toContain('\x1b[?2004l');
    });

    it('round-trips: feeding a preamble reproduces the state', () => {
      const src = feedAll('\x1b[?1049h\x1b[?1002;1006h\x1b[?1004h\x1b[?2004h\x1b[?1h\x1b[?25l');
      const dst = new TerminalModeTracker();
      dst.feed(b(src.preamble()));
      expect(dst.snapshot()).toEqual(src.snapshot());
    });

    it('selects the normal buffer without 1049 (no cursor restore) when not in alt screen', () => {
      const p = new TerminalModeTracker().preamble();
      expect(p.startsWith('\x1b[?47l')).toBe(true);
      expect(p).not.toContain('1049');
      expect(p).toContain('\x1b[?1000l');
    });
  });
});
