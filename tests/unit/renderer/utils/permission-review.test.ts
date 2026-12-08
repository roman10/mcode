import { describe, expect, it } from 'vitest';
import {
  revealHiddenCharacters,
  reviewPermissionRequest,
  type PermissionReviewField,
} from '../../../../src/renderer/utils/permission-review';
import type { PendingPermission } from '../../../../src/shared/types';

type ReviewInput = Pick<PendingPermission, 'toolName' | 'toolInput' | 'tooLarge' | 'inputBytes' | 'summary'>;

function req(toolName: string, toolInput: Record<string, unknown> | null, extra: Partial<ReviewInput> = {}): ReviewInput {
  return {
    toolName,
    toolInput,
    tooLarge: false,
    inputBytes: toolInput ? JSON.stringify(toolInput).length : 0,
    summary: `${toolName} summary`,
    ...extra,
  };
}

/** Every value of the input must appear somewhere in the rendered fields. */
function allText(fields: PermissionReviewField[]): string {
  return fields.map((f) => `${f.label ?? ''} ${f.text}`).join('\n');
}

describe('reviewPermissionRequest', () => {
  it('Bash: the complete command in mono plus its description; allow-able', () => {
    const command = 'npm test -- --grep "auth flow"\necho done';
    const review = reviewPermissionRequest(req('Bash', { command, description: 'Run the auth tests' }));
    expect(review.title).toBe('Run command');
    expect(review.fields).toEqual([
      { label: null, text: 'Run the auth tests', mono: false },
      { label: null, text: command, mono: true },
    ]);
    expect(review).toMatchObject({ fullyShown: true, limit: null });
  });

  it('never truncates a long command', () => {
    const command = `echo ${'x'.repeat(20_000)}`;
    const review = reviewPermissionRequest(req('Bash', { command }));
    expect(review.fields[0].text).toBe(command);
  });

  it('shows every other input key so nothing approved is hidden', () => {
    const review = reviewPermissionRequest(req('Bash', {
      command: 'sleep 100', run_in_background: true, timeout: 600000, dangerouslyDisableSandbox: true,
    }));
    expect(review.fullyShown).toBe(true);
    expect(review.fields).toContainEqual({ label: 'run_in_background', text: 'true', mono: true });
    expect(review.fields).toContainEqual({ label: 'timeout', text: '600000', mono: true });
    expect(review.fields).toContainEqual({ label: 'dangerouslyDisableSandbox', text: 'true', mono: true });
  });

  it('a non-string command is still shown in full (generic field)', () => {
    const review = reviewPermissionRequest(req('Bash', { command: ['rm', '-rf', '/'] }));
    expect(review.fullyShown).toBe(true);
    expect(allText(review.fields)).toContain('"rm"');
    expect(allText(review.fields)).toContain('"-rf"');
  });

  it('WebFetch: URL and prompt', () => {
    const review = reviewPermissionRequest(req('WebFetch', { url: 'https://example.com/a?b=c', prompt: 'Summarise' }));
    expect(review.title).toBe('Fetch URL');
    expect(review.fields).toEqual([
      { label: null, text: 'https://example.com/a?b=c', mono: true },
      { label: 'Prompt', text: 'Summarise', mono: false },
    ]);
    expect(review.fullyShown).toBe(true);
  });

  it('Read / Grep / Glob: path and pattern', () => {
    expect(reviewPermissionRequest(req('Read', { file_path: '/etc/hosts', limit: 20 })).fields).toEqual([
      { label: null, text: '/etc/hosts', mono: true },
      { label: 'limit', text: '20', mono: true },
    ]);
    expect(reviewPermissionRequest(req('Grep', { pattern: 'TODO', path: '/repo', output_mode: 'content' })).fields).toEqual([
      { label: 'Pattern', text: 'TODO', mono: true },
      { label: 'In', text: '/repo', mono: true },
      { label: 'output_mode', text: 'content', mono: true },
    ]);
    const glob = reviewPermissionRequest(req('Glob', { pattern: '**/*.ts' }));
    expect(glob.title).toBe('Find files');
    expect(glob.fields).toEqual([{ label: 'Pattern', text: '**/*.ts', mono: true }]);
    expect(glob.fullyShown).toBe(true);
  });

  it('MCP tools: server · tool and pretty-printed arguments', () => {
    const review = reviewPermissionRequest(req('mcp__github__create_issue', { title: 'Bug', labels: ['a'] }));
    expect(review.title).toBe('github · create_issue');
    expect(review.fields).toEqual([
      { label: 'Arguments', text: JSON.stringify({ title: 'Bug', labels: ['a'] }, null, 2), mono: true },
    ]);
    expect(review.fullyShown).toBe(true);
    expect(reviewPermissionRequest(req('mcp__x__ping', {})).fields).toEqual([
      { label: 'Arguments', text: '{}', mono: true },
    ]);
  });

  it('unknown tools: the whole input, pretty-printed', () => {
    const review = reviewPermissionRequest(req('Task', { description: 'd', prompt: 'p', subagent_type: 'x' }));
    expect(review.title).toBe('Task');
    expect(review.fullyShown).toBe(true);
    expect(review.fields).toEqual([
      { label: 'Input', text: JSON.stringify({ description: 'd', prompt: 'p', subagent_type: 'x' }, null, 2), mono: true },
    ]);
  });

  it.each([
    ['Edit', { file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' }, 'Edit file', '/repo/a.ts'],
    ['MultiEdit', { file_path: '/repo/a.ts', edits: [] }, 'Edit file', '/repo/a.ts'],
    ['Write', { file_path: '/repo/new.ts', content: 'x' }, 'Write file', '/repo/new.ts'],
    ['NotebookEdit', { notebook_path: '/repo/n.ipynb', new_source: 'x' }, 'Edit notebook', '/repo/n.ipynb'],
  ])('%s: path only, never allow-able from a card', (toolName, input, title, path) => {
    const review = reviewPermissionRequest(req(toolName, input));
    expect(review.title).toBe(title);
    expect(review.fields).toEqual([{ label: null, text: path, mono: true }]);
    expect(review).toMatchObject({ fullyShown: false, limit: 'file-change' });
    expect(allText(review.fields)).not.toContain('new_string');
  });

  it('too large: the summary only, never allow-able from a card', () => {
    const review = reviewPermissionRequest(req('Bash', null, { tooLarge: true, inputBytes: 200_000, summary: 'Run cat <<EOF' }));
    expect(review).toMatchObject({ title: 'Run cat <<EOF', fields: [], fullyShown: false, limit: 'too-large' });
  });

  it('reveals characters that could hide part of what is approved', () => {
    const review = reviewPermissionRequest(req('Bash', { command: 'echo safe\u202E; rm -rf ~\u200B\r' }));
    expect(review.fields[0].text).toBe('echo safe⟨U+202E⟩; rm -rf ~⟨U+200B⟩⟨U+000D⟩');
  });
});

describe('revealHiddenCharacters', () => {
  it('keeps newlines and tabs, marks controls, zero-width and bidi characters', () => {
    expect(revealHiddenCharacters('a\tb\nc')).toBe('a\tb\nc');
    expect(revealHiddenCharacters('\u0000\u001b[31m\u007f\u0085\u00AD\u2066\u2069\uFEFF')).toBe(
      '⟨U+0000⟩⟨U+001B⟩[31m⟨U+007F⟩⟨U+0085⟩⟨U+00AD⟩⟨U+2066⟩⟨U+2069⟩⟨U+FEFF⟩',
    );
    expect(revealHiddenCharacters('plain ünïcødé 中文')).toBe('plain ünïcødé 中文');
  });
});
