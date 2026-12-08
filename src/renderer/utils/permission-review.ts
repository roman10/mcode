import { summarizeToolActivity } from '@shared/tool-activity';
import type { PendingPermission } from '@shared/types';

/**
 * What a Kanban card shows for a pending permission request, and whether it
 * may offer Allow there.
 *
 * The rule: Allow is offered on a card only when the card renders the
 * *entire* tool input being approved. So every key of the input ends up in
 * `fields` — the important ones in a tool-specific form (the Bash command,
 * the URL, the path…), anything else verbatim — and nothing is truncated
 * (the card scrolls instead). File-changing tools are the exception: their
 * diff belongs in the terminal's own preview, so the card shows the path and
 * offers only Deny / Open. Requests too large to keep (`tooLarge`) show their
 * one-line summary and are never allow-able from a card.
 *
 * Characters that could hide part of a command on screen (controls,
 * zero-width, bidi overrides) are made visible as ⟨U+XXXX⟩.
 */

export interface PermissionReviewField {
  /** Small caption before the value; null for the tool's main value. */
  label: string | null;
  /** The value, complete. */
  text: string;
  /** Code-like value: monospace, wrapping, preserving whitespace. */
  mono: boolean;
}

export type PermissionReviewLimit = 'file-change' | 'too-large';

export interface PermissionReview {
  title: string;
  fields: PermissionReviewField[];
  /** `fields` render the entire input, so Allow may be offered on a card. */
  fullyShown: boolean;
  /** Why the card can't offer Allow; null when it can. */
  limit: PermissionReviewLimit | null;
}

type ReviewInput = Pick<PendingPermission, 'toolName' | 'toolInput' | 'tooLarge' | 'summary'>;
type Input = Record<string, unknown>;

// C0 controls except tab/newline, DEL, C1, soft hyphen, Arabic letter mark,
// Mongolian vowel separator, zero-width and bidi marks / overrides /
// isolates, line / paragraph separators, word joiner and invisible
// operators, BOM, and interlinear annotation controls.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/g;

export function revealHiddenCharacters(text: string): string {
  return text.replace(HIDDEN, (ch) => `⟨U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`);
}

const FILE_CHANGE_TITLES: Readonly<Record<string, string>> = {
  Edit: 'Edit file',
  MultiEdit: 'Edit file',
  Write: 'Write file',
  NotebookEdit: 'Edit notebook',
};

/** How one input key is shown; `label: null` = the tool's main value. */
interface KeySpec {
  key: string;
  label: string | null;
  mono: boolean;
}

const TOOL_SPECS: Readonly<Record<string, { title: string; keys: KeySpec[] }>> = {
  Bash: {
    title: 'Run command',
    keys: [
      { key: 'description', label: null, mono: false },
      { key: 'command', label: null, mono: true },
    ],
  },
  WebFetch: {
    title: 'Fetch URL',
    keys: [
      { key: 'url', label: null, mono: true },
      { key: 'prompt', label: 'Prompt', mono: false },
    ],
  },
  WebSearch: { title: 'Search the web', keys: [{ key: 'query', label: null, mono: true }] },
  Read: { title: 'Read file', keys: [{ key: 'file_path', label: null, mono: true }] },
  Grep: {
    title: 'Search file contents',
    keys: [
      { key: 'pattern', label: 'Pattern', mono: true },
      { key: 'path', label: 'In', mono: true },
    ],
  },
  Glob: {
    title: 'Find files',
    keys: [
      { key: 'pattern', label: 'Pattern', mono: true },
      { key: 'path', label: 'In', mono: true },
    ],
  },
};

function field(label: string | null, text: string, mono: boolean): PermissionReviewField {
  return { label, text: revealHiddenCharacters(text), mono };
}

function pretty(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? String(value);
}

function isMcpTool(toolName: string): boolean {
  return /^mcp__.+?__.+$/.test(toolName);
}

/** Every key of `input`: the spec'd string values in their form, then the rest verbatim. */
function completeFields(input: Input, keys: KeySpec[]): PermissionReviewField[] {
  const fields: PermissionReviewField[] = [];
  const shown = new Set<string>();
  for (const spec of keys) {
    const value = input[spec.key];
    if (typeof value !== 'string') continue; // not the expected shape: shown verbatim below
    shown.add(spec.key);
    if (value) fields.push(field(spec.label, value, spec.mono));
  }
  for (const [key, value] of Object.entries(input)) {
    if (!shown.has(key)) fields.push(field(key, pretty(value), true));
  }
  return fields;
}

export function reviewPermissionRequest(request: ReviewInput): PermissionReview {
  const { toolName, toolInput } = request;

  if (request.tooLarge || !toolInput) {
    return { title: revealHiddenCharacters(request.summary || toolName), fields: [], fullyShown: false, limit: 'too-large' };
  }

  const fileChangeTitle = FILE_CHANGE_TITLES[toolName];
  if (fileChangeTitle) {
    const path = toolInput.file_path ?? toolInput.notebook_path;
    return {
      title: fileChangeTitle,
      fields: typeof path === 'string' && path ? [field(null, path, true)] : [],
      fullyShown: false,
      limit: 'file-change',
    };
  }

  const spec = TOOL_SPECS[toolName];
  if (spec) {
    return { title: spec.title, fields: completeFields(toolInput, spec.keys), fullyShown: true, limit: null };
  }

  if (isMcpTool(toolName)) {
    const title = summarizeToolActivity({ toolName, toolInput: null, state: 'running' }).target;
    return { title, fields: [field('Arguments', pretty(toolInput), true)], fullyShown: true, limit: null };
  }

  return {
    title: revealHiddenCharacters(toolName),
    fields: Object.keys(toolInput).length > 0 ? [field('Input', pretty(toolInput), true)] : [],
    fullyShown: true,
    limit: null,
  };
}
