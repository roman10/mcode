/**
 * Tracks the DEC private terminal modes a PTY output stream has set, so a
 * replay that starts mid-stream can restore them.
 *
 * Why: TUIs like Claude Code (fullscreen) emit `CSI ? 1049 h` (alt screen),
 * `CSI ? 1000/1002/1003/1006 h` (mouse tracking) and `CSI ? 1004 h` (focus
 * reporting) once at startup. Once the ring buffer window has wrapped past
 * those bytes, a freshly mounted xterm replaying the window never sees them:
 * it stays on the normal buffer with mouse tracking off, so wheel scrolling is
 * dead until something makes the TUI re-assert its modes.
 *
 * The tracker parses `CSI ? Pm h` / `CSI ? Pm l` (multi-param, `;`-separated)
 * and RIS (`ESC c`) for a whitelist of modes and renders a preamble that
 * restores them. It operates on raw UTF-8 bytes (all relevant sequences are
 * ASCII) and only inspects bytes around ESC, found with the native
 * `Buffer.indexOf`, so it is cheap on high-volume output. A sequence split
 * across `feed()` calls is carried in a small pending tail.
 */

const ESC = 0x1b;
const LBRACKET = 0x5b; // '['
const QMARK = 0x3f; // '?'
const SEMI = 0x3b; // ';'
const ZERO = 0x30;
const NINE = 0x39;
const LOWER_H = 0x68; // 'h' (set)
const LOWER_L = 0x6c; // 'l' (reset)
const LOWER_C = 0x63; // 'c' (RIS when preceded by ESC)

/** Longest `ESC [ ? <params> <final>` we will carry across chunks. Longer
 *  candidates are not mode sequences we care about and are abandoned. */
const MAX_PENDING_BYTES = 64;

const MOUSE_PROTOCOL_MODES = new Set([9, 1000, 1002, 1003]);
const MOUSE_ENCODING_MODES = new Set([1005, 1006, 1015, 1016]);
const ALT_SCREEN_MODES = new Set([47, 1047, 1049]);

export interface TerminalModeState {
  /** Alt-screen mode number that is active (47/1047/1049), 0 = normal buffer. */
  altScreen: number;
  /** DECCKM (?1) application cursor keys. */
  appCursorKeys: boolean;
  /** DECTCEM (?25) reset — cursor hidden. */
  cursorHidden: boolean;
  /** Active mouse protocol (9/1000/1002/1003), 0 = none. */
  mouseProtocol: number;
  /** Active mouse encoding (1005/1006/1015/1016), 0 = default (X10). */
  mouseEncoding: number;
  /** ?1004 focus in/out reporting. */
  focusReporting: boolean;
  /** ?2004 bracketed paste. */
  bracketedPaste: boolean;
}

function defaultState(): TerminalModeState {
  return {
    altScreen: 0,
    appCursorKeys: false,
    cursorHidden: false,
    mouseProtocol: 0,
    mouseEncoding: 0,
    focusReporting: false,
    bracketedPaste: false,
  };
}

export class TerminalModeTracker {
  private state: TerminalModeState = defaultState();
  private pending: Buffer | null = null;

  /** Consume the next bytes of the stream, in order. */
  feed(bytes: Uint8Array): void {
    if (bytes.length === 0) return;
    let buf: Buffer = Buffer.isBuffer(bytes)
      ? bytes
      : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
    if (this.pending) {
      buf = Buffer.concat([this.pending, buf]);
      this.pending = null;
    }
    const n = buf.length;
    let i = buf.indexOf(ESC);
    while (i !== -1) {
      const next = this.parseAt(buf, i, n);
      if (next === -1) {
        // Incomplete candidate at the end of input — carry it over.
        if (n - i <= MAX_PENDING_BYTES) this.pending = Buffer.from(buf.subarray(i));
        return;
      }
      i = next < n ? buf.indexOf(ESC, next) : -1;
    }
  }

  /** True when a partial escape sequence is buffered awaiting more bytes. */
  hasPending(): boolean {
    return this.pending !== null;
  }

  snapshot(): TerminalModeState {
    return { ...this.state };
  }

  clone(): TerminalModeTracker {
    const c = new TerminalModeTracker();
    c.state = { ...this.state };
    c.pending = this.pending ? Buffer.from(this.pending) : null;
    return c;
  }

  /**
   * Escape sequences that put a terminal into this tracker's mode state. The
   * output is absolute — every tracked mode is emitted, set or reset — so it
   * also corrects a terminal that already holds stale state (e.g. a hidden
   * tile whose catch-up window wrapped). Alt screen goes first so the
   * remaining modes and the replayed content land on the right buffer.
   *
   * `?47l` (not `?1049l`) is used to select the normal buffer because the
   * 1049 reset also restores the saved cursor, which would move the cursor of
   * a terminal that was never in the alt screen.
   */
  preamble(): string {
    const s = this.state;
    const p = (mode: number, on: boolean): string => `\x1b[?${mode}${on ? 'h' : 'l'}`;
    let out = s.altScreen ? p(s.altScreen, true) : p(47, false);
    out += p(1, s.appCursorKeys);
    out += p(25, !s.cursorHidden);
    // Resetting any one mouse protocol turns mouse tracking off.
    out += s.mouseProtocol ? p(s.mouseProtocol, true) : p(1000, false);
    out += s.mouseEncoding ? p(s.mouseEncoding, true) : p(1006, false);
    out += p(1004, s.focusReporting);
    out += p(2004, s.bracketedPaste);
    return out;
  }

  /**
   * Parse a candidate sequence whose ESC is at `i`. Returns the index to resume
   * scanning from, or -1 if the candidate runs off the end of `buf` and may
   * still complete with more bytes.
   */
  private parseAt(buf: Buffer, i: number, n: number): number {
    if (i + 1 >= n) return -1;
    const b1 = buf[i + 1];
    if (b1 === LOWER_C) {
      this.state = defaultState();
      return i + 2;
    }
    if (b1 !== LBRACKET) return i + 1;
    if (i + 2 >= n) return -1;
    if (buf[i + 2] !== QMARK) return i + 1;
    let j = i + 3;
    while (j < n) {
      const c = buf[j];
      if ((c >= ZERO && c <= NINE) || c === SEMI) {
        j++;
        if (j - i > MAX_PENDING_BYTES) return i + 1;
        continue;
      }
      if (c === LOWER_H || c === LOWER_L) {
        this.applyParams(buf, i + 3, j, c === LOWER_H);
        return j + 1;
      }
      return i + 1; // some other private CSI (e.g. DECRQM `$p`) — not ours
    }
    return -1;
  }

  private applyParams(buf: Buffer, start: number, end: number, set: boolean): void {
    let value = -1;
    for (let k = start; k <= end; k++) {
      const c = k < end ? buf[k] : SEMI;
      if (c === SEMI) {
        if (value >= 0) this.applyMode(value, set);
        value = -1;
      } else {
        value = (value < 0 ? 0 : value * 10) + (c - ZERO);
      }
    }
  }

  private applyMode(mode: number, set: boolean): void {
    const s = this.state;
    if (MOUSE_PROTOCOL_MODES.has(mode)) {
      // xterm semantics: protocols are exclusive; resetting any turns tracking off.
      s.mouseProtocol = set ? mode : 0;
    } else if (MOUSE_ENCODING_MODES.has(mode)) {
      if (set) s.mouseEncoding = mode;
      else if (s.mouseEncoding === mode) s.mouseEncoding = 0;
    } else if (ALT_SCREEN_MODES.has(mode)) {
      s.altScreen = set ? mode : 0;
    } else if (mode === 1) {
      s.appCursorKeys = set;
    } else if (mode === 25) {
      s.cursorHidden = !set;
    } else if (mode === 1004) {
      s.focusReporting = set;
    } else if (mode === 2004) {
      s.bracketedPaste = set;
    }
  }
}
