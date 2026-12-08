import { describe, it, expect } from 'vitest';
import {
  summarizeToolActivity,
  formatToolActivity,
  settleToolActivity,
  serializeToolActivity,
  parseToolActivity,
  sessionActivity,
  redactSecrets,
  TOOL_ACTIVITY_MAX_TARGET,
} from '../../../src/shared/tool-activity';
import type { ToolActivity } from '../../../src/shared/types';

const CWD = '/Users/me/code/partner';
const HOME = '/Users/me';

function summarize(
  toolName: string,
  toolInput: Record<string, unknown> | null,
  state: ToolActivity['state'] = 'running',
): ToolActivity {
  return summarizeToolActivity({ toolName, toolInput, state, cwd: CWD, homeDir: HOME });
}

describe('summarizeToolActivity', () => {
  // [toolName, toolInput, expected verb, expected target]
  const cases: Array<[string, Record<string, unknown> | null, string, string]> = [
    // --- Claude Code ---
    ['Bash', { command: 'pnpm test partner', description: 'Run tests' }, 'Run', 'pnpm test partner'],
    ['Bash', { command: 'git status\ngit diff' }, 'Run', 'git status'],
    ['Bash', { command: `cd ${CWD}/web && npm run build` }, 'Run', 'npm run build'],
    ['Bash', { command: 'cd "/tmp/a b" && ls -la' }, 'Run', 'ls -la'],
    ['Edit', { file_path: `${CWD}/src/partner/sync.ts`, old_string: 'a', new_string: 'b' }, 'Edit', 'src/partner/sync.ts'],
    ['MultiEdit', { file_path: `${CWD}/src/a.ts`, edits: [] }, 'Edit', 'src/a.ts'],
    ['Write', { file_path: `${CWD}/README.md`, content: 'secret body' }, 'Edit', 'README.md'],
    ['NotebookEdit', { notebook_path: `${CWD}/nb/x.ipynb`, new_source: 'x' }, 'Edit', 'nb/x.ipynb'],
    ['Read', { file_path: `${CWD}/src/partner/sync.ts` }, 'Read', 'src/partner/sync.ts'],
    ['Read', { file_path: `${HOME}/.claude/plans/p.md` }, 'Read', '~/.claude/plans/p.md'],
    ['Read', { file_path: '/etc/hosts' }, 'Read', '/etc/hosts'],
    ['Grep', { pattern: 'syncPartner', path: 'src' }, 'Search', '"syncPartner"'],
    ['Glob', { pattern: '**/*.test.ts' }, 'Search', '"**/*.test.ts"'],
    ['WebFetch', { url: 'https://docs.example.com/a/b?token=abc', prompt: 'x' }, 'Fetch', 'docs.example.com'],
    ['WebSearch', { query: 'electron 41 release notes' }, 'Web search', '"electron 41 release notes"'],
    ['Task', { description: 'Find hook payloads', prompt: 'long prompt', subagent_type: 'Explore' }, 'Agent', 'Find hook payloads'],
    ['Agent', { subagent_type: 'Explore', prompt: 'p' }, 'Agent', 'Explore'],
    ['TodoWrite', { todos: [{ content: 'a' }] }, 'Update todos', ''],
    ['ExitPlanMode', { plan: 'big plan' }, 'Present plan', ''],
    ['AskUserQuestion', { questions: [{ question: 'Which DB should we use?' }] }, 'Ask', 'Which DB should we use?'],
    ['Skill', { skill: 'commit' }, 'Skill', 'commit'],
    ['BashOutput', { bash_id: 'b1' }, 'Read output', ''],
    ['KillShell', { shell_id: 'b1' }, 'Stop shell', ''],
    ['LS', { path: `${CWD}/src` }, 'List', 'src'],
    // --- MCP tools (any agent) ---
    ['mcp__plugin_playwright_playwright__browser_wait_for', { time: 2 }, '', 'playwright · browser_wait_for'],
    ['mcp__mcode-devtools__session_list', {}, '', 'mcode-devtools · session_list'],
    ['mcp__claude_ai_Gmail__search', {}, '', 'claude_ai_Gmail · search'],
    ['mcp__plugin_vercel_toolbox__deploy', {}, '', 'vercel_toolbox · deploy'],
    // --- Codex CLI ---
    ['apply_patch', { command: '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** End Patch' }, 'Edit', 'src/a.ts'],
    ['apply_patch', { input: `*** Begin Patch\n*** Add File: ${CWD}/src/new.ts\n+x\n*** End Patch` }, 'Edit', 'src/new.ts'],
    ['shell', { command: ['bash', '-lc', 'cargo test -p core'] }, 'Run', 'cargo test -p core'],
    ['local_shell', { command: ['ls', '-la'] }, 'Run', 'ls -la'],
    ['exec_command', { cmd: 'rg partner src' }, 'Run', 'rg partner src'],
    // --- Copilot CLI ---
    ['bash', { command: 'npm test', description: 'tests' }, 'Run', 'npm test'],
    ['view', { path: `${CWD}/src/a.ts` }, 'Read', 'src/a.ts'],
    ['create', { path: `${CWD}/src/b.ts`, file_text: 'x' }, 'Edit', 'src/b.ts'],
    ['edit', { path: 'src/c.ts', old_str: 'a', new_str: 'b' }, 'Edit', 'src/c.ts'],
    ['str_replace_editor', { command: 'str_replace', path: `${CWD}/src/d.ts` }, 'Edit', 'src/d.ts'],
    ['grep', { pattern: 'TODO' }, 'Search', '"TODO"'],
    ['glob', { pattern: '*.md' }, 'Search', '"*.md"'],
    ['web_fetch', { url: 'https://github.com/x/y' }, 'Fetch', 'github.com'],
    // --- Unknown tools fall back to the bare tool name (never worse than before) ---
    ['SomeFutureTool', { anything: 1 }, '', 'SomeFutureTool'],
    ['report_intent', { intent: 'x' }, '', 'report_intent'],
  ];

  it.each(cases)('%s → verb/target', (toolName, toolInput, verb, target) => {
    const a = summarize(toolName, toolInput);
    expect({ verb: a.verb, target: a.target }).toEqual({ verb, target });
    expect(a.state).toBe('running');
  });

  it('carries the requested state through', () => {
    expect(summarize('Bash', { command: 'ls' }, 'failed').state).toBe('failed');
    expect(summarize('Bash', { command: 'ls' }, 'done').state).toBe('done');
  });

  it('keeps the verb and an empty target when the input was truncated or missing', () => {
    expect(summarize('Bash', { _truncated: true, _originalLength: 9000 })).toEqual({ verb: 'Run', target: '', state: 'running' });
    expect(summarize('Edit', null)).toEqual({ verb: 'Edit', target: '', state: 'running' });
    expect(summarize('Read', { file_path: 42 })).toEqual({ verb: 'Read', target: '', state: 'running' });
  });

  it('shows the path relative to cwd, or "." for the cwd itself', () => {
    expect(summarize('LS', { path: CWD }).target).toBe('.');
    // A sibling directory that merely shares the prefix is not inside cwd.
    expect(summarize('Read', { file_path: `${CWD}-old/x.ts` }).target).toBe('~/code/partner-old/x.ts');
  });

  it('works without cwd / homeDir', () => {
    const a = summarizeToolActivity({ toolName: 'Read', toolInput: { file_path: '/a/b.ts' }, state: 'running' });
    expect(a.target).toBe('/a/b.ts');
  });

  it('bounds the target to a single capped line', () => {
    const a = summarize('Bash', { command: `echo ${'x'.repeat(1000)}` });
    expect(a.target.length).toBeLessThanOrEqual(TOOL_ACTIVITY_MAX_TARGET);
    expect(a.target.endsWith('…')).toBe(true);
  });

  it('strips control and bidi characters and collapses whitespace', () => {
    const a = summarize('Bash', { command: 'echo\t"a"\u0007\u001b[31m  red\u202e  x' });
    expect(a.target).toBe('echo "a" [31m red x');
    expect(summarize('Grep', { pattern: 'a\r\nb' }).target).toBe('"a b"');
  });

  it('cleans an unknown tool name the same way', () => {
    expect(summarize('Bad\nTool', null).target).toBe('Bad Tool');
  });

  it('redacts secrets in the command it keeps', () => {
    const a = summarize('Bash', { command: 'GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123 gh pr list' });
    expect(a.target).not.toContain('ghp_abc');
    expect(a.target).toContain('gh pr list');
  });
});

describe('redactSecrets', () => {
  it.each([
    ['export API_KEY=abc123def456', 'export API_KEY=***'],
    ['MY_SECRET="s3cr3t value" run', 'MY_SECRET=*** run'],
    ['db_password=hunter22 ./x', 'db_password=*** ./x'],
    ['curl -H "Authorization: Bearer eyJhbGciOi.payload.sig" x', 'curl -H "Authorization: Bearer ***" x'],
    ['echo ghp_abcdefghijklmnopqrstuvwxyz0123', 'echo ***'],
    ['echo github_pat_11ABCDEFG0123456789_abcdefghijkl', 'echo ***'],
    ['echo sk-ant-api03-abcdefghijklmnopqrstuv', 'echo ***'],
    ['echo xoxb-1234567890-abcdefghij', 'echo ***'],
    ['aws AKIAIOSFODNN7EXAMPLE s3 ls', 'aws *** s3 ls'],
    ['git clone https://user:pa55w0rd@github.com/x/y', 'git clone https://***@github.com/x/y'],
    ['mysql --password=hunter22 -u root', 'mysql --password=*** -u root'],
    ['tool --api-key hunter22 run', 'tool --api-key *** run'],
  ])('%s', (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
  });

  it('leaves ordinary commands alone', () => {
    expect(redactSecrets('pnpm test partner --watch=false')).toBe('pnpm test partner --watch=false');
    expect(redactSecrets('git log --author=me')).toBe('git log --author=me');
  });
});

describe('formatToolActivity', () => {
  it('joins verb and target; marks done and failed', () => {
    expect(formatToolActivity({ verb: 'Run', target: 'pnpm test', state: 'running' })).toBe('Run pnpm test');
    expect(formatToolActivity({ verb: 'Run', target: 'pnpm test', state: 'done' })).toBe('Run pnpm test · done');
    expect(formatToolActivity({ verb: 'Run', target: 'pnpm test', state: 'failed' })).toBe('Run pnpm test · failed');
  });

  it('omits empty parts', () => {
    expect(formatToolActivity({ verb: 'Update todos', target: '', state: 'running' })).toBe('Update todos');
    expect(formatToolActivity({ verb: '', target: 'playwright · click', state: 'running' })).toBe('playwright · click');
  });
});

describe('settleToolActivity', () => {
  it('turns a running activity into done and leaves the others alone', () => {
    const running: ToolActivity = { verb: 'Run', target: 'ls', state: 'running' };
    expect(settleToolActivity(running)).toEqual({ ...running, state: 'done' });
    const failed: ToolActivity = { ...running, state: 'failed' };
    expect(settleToolActivity(failed)).toBe(failed);
  });
});

describe('serialize / parse', () => {
  it('round-trips', () => {
    const a: ToolActivity = { verb: 'Edit', target: 'src/a.ts', state: 'done' };
    expect(parseToolActivity(serializeToolActivity(a))).toEqual(a);
  });

  it('returns null for null, malformed JSON and wrong shapes', () => {
    expect(parseToolActivity(null)).toBeNull();
    expect(parseToolActivity('')).toBeNull();
    expect(parseToolActivity('{nope')).toBeNull();
    expect(parseToolActivity('"Run"')).toBeNull();
    expect(parseToolActivity(JSON.stringify({ verb: 'Run', target: 'x', state: 'weird' }))).toBeNull();
    expect(parseToolActivity(JSON.stringify({ verb: 1, target: 'x', state: 'done' }))).toBeNull();
  });

  it('only persists the three summary fields', () => {
    const extra = { verb: 'Run', target: 'ls', state: 'running', input: { command: 'ls' } } as unknown as ToolActivity;
    expect(JSON.parse(serializeToolActivity(extra))).toEqual({ verb: 'Run', target: 'ls', state: 'running' });
  });
});

describe('sessionActivity', () => {
  const base = { status: 'active' as const, lastActivity: null, lastTool: null };

  it('returns the stored activity', () => {
    const a: ToolActivity = { verb: 'Run', target: 'ls', state: 'running' };
    expect(sessionActivity({ ...base, lastActivity: a, lastTool: 'Bash' })).toBe(a);
  });

  it('falls back to the bare last tool for rows written before the activity column', () => {
    expect(sessionActivity({ ...base, lastTool: 'Bash' })).toEqual({ verb: '', target: 'Bash', state: 'done' });
  });

  it('is null with nothing to show, and for ended sessions', () => {
    expect(sessionActivity(base)).toBeNull();
    expect(sessionActivity({
      status: 'ended',
      lastActivity: { verb: 'Run', target: 'ls', state: 'done' },
      lastTool: 'Bash',
    })).toBeNull();
  });
});
