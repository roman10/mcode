import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  TerminalTitleTracker,
  TerminalTitleMonitor,
  MAX_TITLE_SEQUENCE_LENGTH,
} from '../../../src/main/pty/terminal-title-tracker';

function feedAll(...chunks: string[]): Array<string | null> {
  const t = new TerminalTitleTracker();
  return chunks.map((c) => t.feed(c));
}

describe('TerminalTitleTracker', () => {
  it('returns null for output without a title', () => {
    expect(feedAll('hello world\r\n')).toEqual([null]);
  });

  it('parses OSC 0 terminated by BEL', () => {
    expect(feedAll('before\x1b]0;my-title\x07after')).toEqual(['my-title']);
  });

  it('parses OSC 2 terminated by BEL', () => {
    expect(feedAll('\x1b]2;window title\x07')).toEqual(['window title']);
  });

  it('parses the ST terminator (ESC \\)', () => {
    expect(feedAll('\x1b]0;st-title\x1b\\rest')).toEqual(['st-title']);
    expect(feedAll('\x1b]2;st-two\x1b\\')).toEqual(['st-two']);
  });

  it('ignores OSC 1 (icon name only) and other OSC numbers', () => {
    expect(feedAll('\x1b]1;icon\x07')).toEqual([null]);
    expect(feedAll('\x1b]8;;https://example.com\x07link\x1b]8;;\x07')).toEqual([null]);
    expect(feedAll('\x1b]133;A\x07')).toEqual([null]);
    expect(feedAll('\x1b]20;nope\x07')).toEqual([null]);
  });

  it('ignores non-OSC escape sequences', () => {
    expect(feedAll('\x1b[31mred\x1b[0m\x1b[?1049h')).toEqual([null]);
  });

  it('returns the last title when a chunk holds several', () => {
    expect(feedAll('\x1b]0;first\x07text\x1b]2;second\x07')).toEqual(['second']);
  });

  it('ignores an empty title', () => {
    expect(feedAll('\x1b]0;\x07')).toEqual([null]);
    expect(feedAll('\x1b]0;real\x07\x1b]0;\x07')).toEqual(['real']);
  });

  it('preserves multibyte titles (Braille spinner, emoji, CJK)', () => {
    expect(feedAll('\x1b]0;\u2810 Fixing bug\x07')).toEqual(['\u2810 Fixing bug']);
    expect(feedAll('\x1b]0;\u{1F680} \u4E2D\u6587\x07')).toEqual(['\u{1F680} \u4E2D\u6587']);
  });

  it('handles a sequence split across chunks at every position', () => {
    const seq = 'ab\x1b]0;\u2733 split title\x1b\\cd';
    for (let cut = 0; cut <= seq.length; cut++) {
      const results = feedAll(seq.slice(0, cut), seq.slice(cut));
      expect(results.filter((r) => r !== null), `cut=${cut}`).toEqual(['\u2733 split title']);
    }
  });

  it('handles a sequence split across three chunks', () => {
    expect(feedAll('\x1b', ']0;ti', 'tle\x07')).toEqual([null, null, 'title']);
  });

  it('abandons over-long sequences without wedging later titles', () => {
    const t = new TerminalTitleTracker();
    const long = 'x'.repeat(MAX_TITLE_SEQUENCE_LENGTH + 10);
    expect(t.feed(`\x1b]0;${long}`)).toBeNull();
    expect(t.hasPending()).toBe(false);
    expect(t.feed(`${long}\x07`)).toBeNull();
    expect(t.feed('\x1b]0;after\x07')).toBe('after');
  });

  it('abandons a sequence that grows past the cap across chunks', () => {
    const t = new TerminalTitleTracker();
    const half = 'y'.repeat(Math.ceil(MAX_TITLE_SEQUENCE_LENGTH / 2) + 5);
    expect(t.feed(`\x1b]0;${half}`)).toBeNull();
    expect(t.hasPending()).toBe(true);
    expect(t.feed(half)).toBeNull();
    expect(t.hasPending()).toBe(false);
    expect(t.feed('\x07\x1b]2;ok\x07')).toBe('ok');
  });

  it('abandons a title interrupted by another escape and parses the next one', () => {
    expect(feedAll('\x1b]0;broken\x1b[0m\x1b]0;good\x07')).toEqual(['good']);
  });
});

describe('TerminalTitleMonitor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('emits the first title immediately', () => {
    const onTitle = vi.fn();
    const m = new TerminalTitleMonitor({ onTitle, throttleMs: 250 });
    m.feed('s1', '\x1b]0;hello\x07');
    expect(onTitle).toHaveBeenCalledExactlyOnceWith('s1', 'hello');
  });

  it('applies the normalize function and dedupes on its output', () => {
    const onTitle = vi.fn();
    const m = new TerminalTitleMonitor({
      onTitle,
      throttleMs: 250,
      normalize: (_id, title) => title.replace(/^[\u2800-\u28FF]\s*/, '* '),
    });
    m.feed('s1', '\x1b]0;\u2801 task\x07');
    vi.advanceTimersByTime(300);
    m.feed('s1', '\x1b]0;\u2802 task\x07');
    vi.advanceTimersByTime(300);
    m.feed('s1', '\x1b]0;\u2804 task\x07');
    vi.advanceTimersByTime(300);
    expect(onTitle).toHaveBeenCalledExactlyOnceWith('s1', '* task');
  });

  it('skips a title identical to the last emitted one', () => {
    const onTitle = vi.fn();
    const m = new TerminalTitleMonitor({ onTitle, throttleMs: 250 });
    m.feed('s1', '\x1b]0;same\x07');
    vi.advanceTimersByTime(1000);
    m.feed('s1', '\x1b]0;same\x07');
    vi.advanceTimersByTime(1000);
    expect(onTitle).toHaveBeenCalledTimes(1);
  });

  it('throttles rapid changes and emits the latest on the trailing edge', () => {
    const onTitle = vi.fn();
    const m = new TerminalTitleMonitor({ onTitle, throttleMs: 250 });
    m.feed('s1', '\x1b]0;a\x07');
    m.feed('s1', '\x1b]0;b\x07');
    vi.advanceTimersByTime(100);
    m.feed('s1', '\x1b]0;c\x07');
    expect(onTitle.mock.calls).toEqual([['s1', 'a']]);
    vi.advanceTimersByTime(149);
    expect(onTitle).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(onTitle.mock.calls).toEqual([['s1', 'a'], ['s1', 'c']]);
  });

  it('drops a trailing emit that reverted to the last emitted title', () => {
    const onTitle = vi.fn();
    const m = new TerminalTitleMonitor({ onTitle, throttleMs: 250 });
    m.feed('s1', '\x1b]0;a\x07');
    m.feed('s1', '\x1b]0;b\x07');
    m.feed('s1', '\x1b]0;a\x07');
    vi.advanceTimersByTime(500);
    expect(onTitle.mock.calls).toEqual([['s1', 'a']]);
  });

  it('throttles sessions independently', () => {
    const onTitle = vi.fn();
    const m = new TerminalTitleMonitor({ onTitle, throttleMs: 250 });
    m.feed('s1', '\x1b]0;one\x07');
    m.feed('s2', '\x1b]0;two\x07');
    expect(onTitle.mock.calls).toEqual([['s1', 'one'], ['s2', 'two']]);
  });

  it('keeps a split sequence per session', () => {
    const onTitle = vi.fn();
    const m = new TerminalTitleMonitor({ onTitle, throttleMs: 250 });
    m.feed('s1', '\x1b]0;fir');
    m.feed('s2', '\x1b]0;sec');
    m.feed('s1', 'st\x07');
    m.feed('s2', 'ond\x07');
    expect(onTitle.mock.calls).toEqual([['s1', 'first'], ['s2', 'second']]);
  });

  it('flushes a pending trailing title when the session is removed', () => {
    const onTitle = vi.fn();
    const m = new TerminalTitleMonitor({ onTitle, throttleMs: 250 });
    m.feed('s1', '\x1b]0;a\x07');
    m.feed('s1', '\x1b]0;final\x07');
    m.remove('s1');
    expect(onTitle.mock.calls).toEqual([['s1', 'a'], ['s1', 'final']]);
    vi.advanceTimersByTime(1000);
    expect(onTitle).toHaveBeenCalledTimes(2);
  });

  it('forgets session state after removal', () => {
    const onTitle = vi.fn();
    const m = new TerminalTitleMonitor({ onTitle, throttleMs: 250 });
    m.feed('s1', '\x1b]0;a\x07');
    m.remove('s1');
    m.feed('s1', '\x1b]0;a\x07');
    expect(onTitle).toHaveBeenCalledTimes(2);
  });

  it('dispose cancels pending trailing emits', () => {
    const onTitle = vi.fn();
    const m = new TerminalTitleMonitor({ onTitle, throttleMs: 250 });
    m.feed('s1', '\x1b]0;a\x07');
    m.feed('s1', '\x1b]0;b\x07');
    m.dispose();
    vi.advanceTimersByTime(1000);
    expect(onTitle).toHaveBeenCalledTimes(1);
  });

  it('skips titles that normalize to an empty string', () => {
    const onTitle = vi.fn();
    const m = new TerminalTitleMonitor({ onTitle, throttleMs: 250, normalize: () => '' });
    m.feed('s1', '\x1b]0;x\x07');
    expect(onTitle).not.toHaveBeenCalled();
  });
});
