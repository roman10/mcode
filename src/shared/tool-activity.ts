import type { SessionInfo, ToolActivity, ToolActivityState } from './types-sessions';

/**
 * The activity line: turns a hook's (tool name, tool input) into a short,
 * human-readable `{ verb, target, state }` — "Run pnpm test", "Edit
 * src/a.ts" — so a session's card shows what its agent is doing without
 * opening the terminal.
 *
 * Pure and shared: main summarises and persists the result (only the
 * summary, never the tool input); the renderer only formats it. Every value
 * is single-line, length-capped and secret-redacted here, so callers never
 * need to sanitise.
 */

/** Longest target kept (and stored); longer ones end in an ellipsis. */
export const TOOL_ACTIVITY_MAX_TARGET = 160;
const MAX_VERB = 40;
/** Raw text examined per value, so redaction regexes stay cheap. */
const MAX_SCAN = 1000;

export interface ToolActivityInput {
  toolName: string;
  toolInput: Record<string, unknown> | null;
  state: ToolActivityState;
  /** The agent's working directory: paths inside it are shown relative. */
  cwd?: string | null;
  /** Paths under it are shown with a leading `~`. */
  homeDir?: string | null;
}

type Input = Record<string, unknown>;
interface PathContext {
  cwd: string | null;
  homeDir: string | null;
}
interface Summary {
  verb: string;
  target: string;
}
type Summarizer = (input: Input, ctx: PathContext) => Summary;

// ---------------------------------------------------------------------------
// Input readers
// ---------------------------------------------------------------------------

/** First string value among `keys`, or ''. */
function str(input: Input, ...keys: string[]): string {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === 'string' && value) return value;
  }
  return '';
}

function firstLine(text: string): string {
  return text.slice(0, MAX_SCAN).split(/\r\n|\r|\n/).find((line) => line.trim()) ?? '';
}

/** `cd <dir> && cmd` → `cmd`: the directory hop hides the part that matters. */
function stripLeadingCd(command: string): string {
  const cd = /^\s*cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*&&\s*/;
  let rest = command;
  while (cd.test(rest)) rest = rest.replace(cd, '');
  return rest;
}

/** Shell command from `command` (string or argv array, Codex) or `cmd`. */
function shellCommand(input: Input): string {
  return stripLeadingCd(firstLine(rawShellCommand(input)));
}

function rawShellCommand(input: Input): string {
  const command = input.command;
  if (typeof command === 'string') return command;
  if (Array.isArray(command) && command.every((part) => typeof part === 'string')) {
    const argv = command as string[];
    // ["bash", "-lc", "<script>"] → the script itself.
    const isShellC = argv.length >= 3 && /(^|\/)(ba|z|da)?sh$/.test(argv[0]) && /^-l?c$/.test(argv[1]);
    return isShellC ? argv[2] : argv.join(' ');
  }
  return str(input, 'cmd');
}

function displayPath(path: string, ctx: PathContext): string {
  for (const [base, prefix] of [[ctx.cwd, ''], [ctx.homeDir, '~/']] as const) {
    if (!base) continue;
    const root = base.replace(/\/+$/, '');
    if (path === root) return prefix ? '~' : '.';
    if (path.startsWith(`${root}/`)) return prefix + path.slice(root.length + 1);
  }
  return path;
}

function pathTarget(input: Input, ctx: PathContext): string {
  const path = str(input, 'file_path', 'notebook_path', 'path', 'filePath');
  return path ? displayPath(path, ctx) : '';
}

function quoted(text: string): string {
  return text ? `"${text}"` : '';
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** Files named in a Codex `apply_patch` envelope: the first, plus how many more. */
function patchTarget(input: Input, ctx: PathContext): string {
  const raw = input.command ?? input.input ?? input.patch;
  const patch = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.join('\n') : '';
  const files = Array.from(patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm), (m) => m[1].trim());
  if (files.length === 0) return '';
  const first = displayPath(files[0], ctx);
  return files.length > 1 ? `${first} +${files.length - 1} more` : first;
}

function firstQuestion(input: Input): string {
  const questions = input.questions;
  if (!Array.isArray(questions) || questions.length === 0) return '';
  const q = questions[0] as unknown;
  return q && typeof q === 'object' ? str(q as Input, 'question', 'header') : '';
}

// ---------------------------------------------------------------------------
// Per-tool table
// ---------------------------------------------------------------------------

const run: Summarizer = (input) => ({ verb: 'Run', target: shellCommand(input) });
const edit: Summarizer = (input, ctx) => ({ verb: 'Edit', target: pathTarget(input, ctx) });
const read: Summarizer = (input, ctx) => ({ verb: 'Read', target: pathTarget(input, ctx) });
const search: Summarizer = (input) => ({ verb: 'Search', target: quoted(str(input, 'pattern', 'query')) });
const fetch: Summarizer = (input) => ({ verb: 'Fetch', target: hostOf(str(input, 'url')) });
const agent: Summarizer = (input) => ({ verb: 'Agent', target: str(input, 'description', 'subagent_type', 'agent_type') });
const fixed = (verb: string): Summarizer => () => ({ verb, target: '' });

/**
 * Keyed by the exact tool name each agent reports. Names are distinct across
 * agents (Claude's are PascalCase, Copilot's lowercase, Codex's snake_case),
 * so one table serves every agent type. Anything not listed — or an MCP tool,
 * handled separately — falls back to the bare tool name.
 */
const TOOL_SUMMARIZERS: ReadonlyMap<string, Summarizer> = new Map<string, Summarizer>([
  // Claude Code
  ['Bash', run],
  ['Edit', edit],
  ['MultiEdit', edit],
  ['Write', edit],
  ['NotebookEdit', edit],
  ['Read', read],
  ['Grep', search],
  ['Glob', search],
  ['LS', (input, ctx) => ({ verb: 'List', target: pathTarget(input, ctx) })],
  ['WebFetch', fetch],
  ['WebSearch', (input) => ({ verb: 'Web search', target: quoted(str(input, 'query')) })],
  ['Task', agent],
  ['Agent', agent],
  ['TodoWrite', fixed('Update todos')],
  ['ExitPlanMode', fixed('Present plan')],
  ['AskUserQuestion', (input) => ({ verb: 'Ask', target: firstQuestion(input) })],
  ['Skill', (input) => ({ verb: 'Skill', target: str(input, 'skill', 'command') })],
  ['BashOutput', fixed('Read output')],
  ['KillShell', fixed('Stop shell')],
  ['KillBash', fixed('Stop shell')],
  // Codex CLI ("Bash" above covers its Claude-compatible shell hook)
  ['apply_patch', (input, ctx) => ({ verb: 'Edit', target: patchTarget(input, ctx) })],
  ['shell', run],
  ['local_shell', run],
  ['exec_command', run],
  // Copilot CLI
  ['bash', run],
  ['view', read],
  ['create', edit],
  ['edit', edit],
  ['str_replace_editor', (input, ctx) => (input.command === 'view' ? read(input, ctx) : edit(input, ctx))],
  ['grep', search],
  ['glob', search],
  ['web_fetch', fetch],
]);

/**
 * `mcp__plugin_playwright_playwright__browser_click` → `playwright · browser_click`.
 * Plugin-provided servers are named `plugin_<plugin>_<server>`; the prefix is
 * dropped and a repeated `<x>_<x>` collapses to `<x>`.
 */
function mcpTarget(toolName: string): string | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(toolName);
  if (!m) return null;
  let server = m[1].replace(/^plugin_/, '');
  const half = (server.length - 1) / 2;
  if (Number.isInteger(half) && server[half] === '_' && server.slice(0, half) === server.slice(half + 1)) {
    server = server.slice(0, half);
  }
  return `${server} · ${m[2]}`;
}

// ---------------------------------------------------------------------------
// Bounding: single line, capped, redacted
// ---------------------------------------------------------------------------

const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  // scheme://user:password@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1***@'],
  // NAME=value where NAME looks secret-bearing (GITHUB_TOKEN, db_password, STRIPE_KEY…)
  [/\b([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|_KEY|CREDENTIALS?)[A-Za-z0-9_]*)=("[^"]*"|'[^']*'|\S+)/gi, '$1=***'],
  // --password=value / --token value
  [/(--?(?:password|passwd|token|secret|api[-_]?key|access[-_]?key|auth[-_]?token)(?:=|\s+))("[^"]*"|'[^']*'|\S+)/gi, '$1***'],
  // Authorization: Bearer <token>
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***'],
  // Well-known token formats
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|[sr]k_(?:live|test)_[A-Za-z0-9]{10,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36})/g, '***'],
];

/** Masks credentials that commonly appear in shell commands and URLs. */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), text);
}

// C0/C1 controls, zero-width and bidi-override characters.
// eslint-disable-next-line no-control-regex
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g;

function toSingleLine(text: string, max: number): string {
  const line = text.replace(UNPRINTABLE, ' ').replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function summarizeToolActivity({ toolName, toolInput, state, cwd, homeDir }: ToolActivityInput): ToolActivity {
  const summarize = TOOL_SUMMARIZERS.get(toolName);
  const { verb, target } = summarize
    ? summarize(toolInput ?? {}, { cwd: cwd ?? null, homeDir: homeDir ?? null })
    : { verb: '', target: mcpTarget(toolName) ?? toolName };
  return {
    verb: toSingleLine(verb, MAX_VERB),
    target: toSingleLine(redactSecrets(target.slice(0, MAX_SCAN)), TOOL_ACTIVITY_MAX_TARGET),
    state,
  };
}

/** The one text form: "Run pnpm test", "… · done", "… · failed". */
export function formatToolActivity(activity: ToolActivity): string {
  const text = [activity.verb, activity.target].filter(Boolean).join(' ');
  return activity.state === 'running' ? text : `${text} · ${activity.state}`;
}

/** The turn ended (Stop): a still-running activity is now done. */
export function settleToolActivity(activity: ToolActivity): ToolActivity {
  return activity.state === 'running' ? { ...activity, state: 'done' } : activity;
}

const STATES: ReadonlySet<string> = new Set<ToolActivityState>(['running', 'done', 'failed']);

export function serializeToolActivity(activity: ToolActivity): string {
  return JSON.stringify({ verb: activity.verb, target: activity.target, state: activity.state });
}

/** Parses the persisted column; null for empty, malformed or foreign data. */
export function parseToolActivity(raw: string | null): ToolActivity | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    if (
      value && typeof value === 'object'
      && typeof value.verb === 'string'
      && typeof value.target === 'string'
      && typeof value.state === 'string' && STATES.has(value.state)
    ) {
      return { verb: value.verb, target: value.target, state: value.state as ToolActivityState };
    }
  } catch {
    // fall through
  }
  return null;
}

/**
 * What a session's activity line shows: nothing once ended; the stored
 * activity; or, for rows written before the activity existed, the bare last
 * tool name (state unknown, so not claimed to be running).
 */
export function sessionActivity(
  session: Pick<SessionInfo, 'status' | 'lastActivity' | 'lastTool'>,
): ToolActivity | null {
  if (session.status === 'ended') return null;
  if (session.lastActivity) return session.lastActivity;
  return session.lastTool ? { verb: '', target: session.lastTool, state: 'done' } : null;
}
