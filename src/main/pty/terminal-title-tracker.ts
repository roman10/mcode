/**
 * Extracts terminal window titles (OSC 0 / OSC 2) from a PTY output stream in
 * the main process.
 *
 * Why: agent CLIs (Claude Code in particular) publish a meaningful session
 * title via `ESC ] 0 ; title BEL`. That title used to be read only by the
 * renderer's xterm (`onTitleChange`), which never sees the bytes while a
 * terminal is hidden (live writes are dropped), disposed, or never mounted, so
 * the session label went stale. Parsing the stream here keeps the label
 * current regardless of what the renderer shows.
 *
 * Mirrors `TerminalModeTracker`: only the text around ESC is inspected (found
 * with the native `indexOf`), a sequence split across `feed()` calls is
 * carried in a small pending tail, and over-long candidates are abandoned so a
 * malformed stream cannot wedge the tracker. Input is the already-decoded
 * string stream the broker delivers, so multibyte titles need no extra work.
 *
 * Handles `ESC ] 0 ; t BEL`, `ESC ] 2 ; t BEL` and the ST terminator `ESC \`.
 * OSC 1 (icon name only) and every other OSC number are ignored.
 */

const ESC = '\x1b';
const BEL = '\x07';

/** Longest `ESC ] Ps ; title <terminator>` we will scan or carry across
 *  chunks. Longer candidates are abandoned. */
export const MAX_TITLE_SEQUENCE_LENGTH = 1024;

/** Longest numeric `Ps` we accept before giving up on a candidate. */
const MAX_PS_LENGTH = 4;

/** Sentinel: candidate runs off the end of the input and may still complete. */
const INCOMPLETE = -1;

export class TerminalTitleTracker {
  private pending: string | null = null;
  private lastTitle: string | null = null;

  /**
   * Consume the next chunk of the stream, in order. Returns the last
   * non-empty title completed within this chunk, or null if none.
   */
  feed(data: string): string | null {
    if (data.length === 0) return null;
    let s = data;
    if (this.pending !== null) {
      s = this.pending + s;
      this.pending = null;
    }
    this.lastTitle = null;
    const n = s.length;
    let i = s.indexOf(ESC);
    while (i !== -1) {
      const next = this.parseAt(s, i, n);
      if (next === INCOMPLETE) {
        if (n - i <= MAX_TITLE_SEQUENCE_LENGTH) this.pending = s.slice(i);
        break;
      }
      i = next < n ? s.indexOf(ESC, next) : -1;
    }
    return this.lastTitle;
  }

  /** True when a partial escape sequence is buffered awaiting more input. */
  hasPending(): boolean {
    return this.pending !== null;
  }

  /**
   * Parse a candidate whose ESC is at `i`. Returns the index to resume
   * scanning from, or INCOMPLETE if the candidate may still complete.
   */
  private parseAt(s: string, i: number, n: number): number {
    if (i + 1 >= n) return INCOMPLETE;
    if (s[i + 1] !== ']') return i + 1;

    // Ps: decimal digits terminated by ';'
    let j = i + 2;
    while (j < n && s[j] >= '0' && s[j] <= '9') {
      if (j - (i + 2) >= MAX_PS_LENGTH) return i + 1;
      j++;
    }
    if (j >= n) return INCOMPLETE;
    if (s[j] !== ';') return i + 1;
    const ps = s.slice(i + 2, j);
    if (ps !== '0' && ps !== '2') return i + 1;

    // Title body up to BEL or ST (ESC \)
    const start = j + 1;
    for (let k = start; k < n; k++) {
      if (k - i > MAX_TITLE_SEQUENCE_LENGTH) return i + 1;
      const c = s[k];
      if (c === BEL) {
        this.accept(s.slice(start, k));
        return k + 1;
      }
      if (c === ESC) {
        if (k + 1 >= n) return INCOMPLETE;
        if (s[k + 1] === '\\') {
          this.accept(s.slice(start, k));
          return k + 2;
        }
        // Interrupted by another escape sequence: abandon, rescan from it.
        return k;
      }
    }
    return INCOMPLETE;
  }

  private accept(title: string): void {
    if (title.length > 0) this.lastTitle = title;
  }
}

interface SessionTitleState {
  tracker: TerminalTitleTracker;
  /** Last label passed to onTitle. */
  lastEmitted: string | null;
  /** Latest label awaiting the trailing edge of the throttle window. */
  pendingLabel: string | null;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface TerminalTitleMonitorOptions {
  /** Called with a new, deduplicated, throttled label for a session. */
  onTitle: (id: string, label: string) => void;
  /** Maps a raw title to the label to store (e.g. agent icon normalization).
   *  Deduplication compares the normalized value. */
  normalize?: (id: string, title: string) => string;
  /** Minimum interval between emits per session. */
  throttleMs?: number;
}

/** Default per-session throttle window for title-driven label updates. */
export const TITLE_THROTTLE_MS = 250;

/**
 * Per-session title tracking with deduplication and a leading + trailing
 * throttle, so spinner-style title animations do not turn into a DB write and
 * broadcast per frame.
 */
export class TerminalTitleMonitor {
  private sessions = new Map<string, SessionTitleState>();
  private readonly onTitle: (id: string, label: string) => void;
  private readonly normalize: (id: string, title: string) => string;
  private readonly throttleMs: number;

  constructor(options: TerminalTitleMonitorOptions) {
    this.onTitle = options.onTitle;
    this.normalize = options.normalize ?? ((_id, title) => title);
    this.throttleMs = options.throttleMs ?? TITLE_THROTTLE_MS;
  }

  feed(id: string, data: string): void {
    let state = this.sessions.get(id);
    if (!state) {
      state = {
        tracker: new TerminalTitleTracker(),
        lastEmitted: null,
        pendingLabel: null,
        timer: null,
      };
      this.sessions.set(id, state);
    }
    const title = state.tracker.feed(data);
    if (title === null) return;
    const label = this.normalize(id, title);
    if (!label) return;

    if (state.timer) {
      // Inside the throttle window: remember the latest for the trailing edge.
      state.pendingLabel = label;
      return;
    }
    if (label !== state.lastEmitted) this.emit(id, state, label);
  }

  /** Emit any pending trailing label now and forget the session. */
  remove(id: string): void {
    const state = this.sessions.get(id);
    if (!state) return;
    this.sessions.delete(id);
    if (state.timer) clearTimeout(state.timer);
    const label = state.pendingLabel;
    if (label !== null && label !== state.lastEmitted) this.onTitle(id, label);
  }

  /** Drop all state without emitting pending labels. */
  dispose(): void {
    for (const state of this.sessions.values()) {
      if (state.timer) clearTimeout(state.timer);
    }
    this.sessions.clear();
  }

  private emit(id: string, state: SessionTitleState, label: string): void {
    state.lastEmitted = label;
    state.pendingLabel = null;
    // Open a throttle window so bursts right after this emit are coalesced.
    state.timer = setTimeout(() => this.fireTrailing(id), this.throttleMs);
    this.onTitle(id, label);
  }

  private fireTrailing(id: string): void {
    const state = this.sessions.get(id);
    if (!state) return;
    state.timer = null;
    const label = state.pendingLabel;
    state.pendingLabel = null;
    if (label === null || label === state.lastEmitted) return;
    this.emit(id, state, label);
  }
}
