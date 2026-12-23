import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { POLL_TAIL_BYTES } from '../../../src/shared/constants';
import {
  detectBlockingPrompt,
  hasCodexPermissionPrompt,
  hasPermissionPrompt,
  isAtClaudePrompt,
  isAtUserChoice,
  parseUserChoices,
  showsAgentPrompt,
} from '../../../src/main/session/prompt-detect';

describe('recorded Codex terminal output', () => {
  const recorded = (name: string): string =>
    readFileSync(join(__dirname, '../../fixtures/codex-tui', `${name}.raw`), 'utf8').slice(-POLL_TAIL_BYTES);

  it('blocks typing while the approval menu is open', () => {
    expect(detectBlockingPrompt(recorded('approval-menu'))).toBe('Permission prompt detected');
  });

  it.each(['approval-answered', 'resumed-idle'])('is ready for input: %s', (name) => {
    expect(detectBlockingPrompt(recorded(name))).toBeNull();
    expect(showsAgentPrompt('codex', recorded(name))).toBe(true);
  });
});

describe('isAtClaudePrompt', () => {
  it('detects a clean prompt', () => {
    expect(isAtClaudePrompt('some output\n❯ ')).toBe(true);
  });

  it('detects prompt with short status bar tail', () => {
    // Status bar content after ❯ is typically < 300 chars
    const tail = '❯ ' + 'x'.repeat(100);
    expect(isAtClaudePrompt(tail)).toBe(true);
  });

  it('rejects when no prompt character present', () => {
    expect(isAtClaudePrompt('just some terminal output')).toBe(false);
    expect(isAtClaudePrompt('')).toBe(false);
  });

  it('accepts moderate status bar accumulation after prompt', () => {
    // Status bar updates accumulate ~80-100 stripped chars each;
    // 500 chars is within the 800-char threshold
    const tail = '❯ ' + 'x'.repeat(500);
    expect(isAtClaudePrompt(tail)).toBe(true);
  });

  it('rejects when substantial content follows the prompt', () => {
    // More than 800 chars after ❯ means Claude is still outputting
    const tail = '❯ ' + 'x'.repeat(900);
    expect(isAtClaudePrompt(tail)).toBe(false);
  });

  it('accepts a few newlines in status bar tail', () => {
    const tail = '❯ \nstatus1\nstatus2\nstatus3\n';
    expect(isAtClaudePrompt(tail)).toBe(true);
  });

  it('rejects when too many newlines follow the prompt', () => {
    // More than 5 newlines = multi-line output, not status bar
    const tail = '❯ \nline1\nline2\nline3\nline4\nline5\nline6\n';
    expect(isAtClaudePrompt(tail)).toBe(false);
  });

  it('handles ANSI sequences around the prompt', () => {
    const tail = '\x1b[32m❯\x1b[0m ';
    expect(isAtClaudePrompt(tail)).toBe(true);
  });

  it('uses the last prompt character when multiple exist', () => {
    // Earlier ❯ in output, last one is the actual prompt
    const tail = 'previous ❯ output\n❯ ';
    expect(isAtClaudePrompt(tail)).toBe(true);
  });
});

describe('isAtUserChoice', () => {
  it('detects a numbered choice menu', () => {
    const menu = `
❯ 1. Yes, and bypass permissions
  2. Yes, manually approve edits
  3. Type here to tell Claude what to change
`;
    expect(isAtUserChoice(menu)).toBe(true);
  });

  it('detects a menu whose cursor is not followed by a space in the raw stream (Write/Edit dialog)', () => {
    // Claude positions the option text with cursor-forward escapes, so once ANSI is stripped
    // the stream reads "❯1. Yes". Seen live in the "Do you want to create note.txt?" dialog.
    const menu = 'Do you want to create note.txt?❯1. Yes   2. Yes, and switch to accept edits   3. NoTab to amend';
    expect(isAtUserChoice(menu)).toBe(true);
  });

  it('rejects a normal prompt without choices', () => {
    expect(isAtUserChoice('❯ ')).toBe(false);
  });

  it('rejects when no prompt character present', () => {
    expect(isAtUserChoice('just text')).toBe(false);
    expect(isAtUserChoice('')).toBe(false);
  });

  it('anchors on the last ❯ regardless of buffer size', () => {
    // Menu preceded by lots of content — last ❯ is the menu cursor
    const menu = '❯ 1. Option one\n  2. Option two\n';
    const padding = 'x'.repeat(2000);
    expect(isAtUserChoice(padding + menu)).toBe(true);
  });

  it('stays true when status bar accumulates after menu', () => {
    // Status bar writes appear after the menu in the linear buffer
    // but don't add new ❯ characters, so last ❯ is still the menu cursor
    const menu = '❯ 1. Option one\n  2. Option two\n';
    const statusBar = 'x'.repeat(700);
    expect(isAtUserChoice(menu + statusBar)).toBe(true);
  });

  it('detects menu rendered with cursor-right sequences (CSI 1C)', () => {
    const raw =
      '\x1b[38;2;177;185;249m❯\x1b[1C\x1b[38;2;153;153;153m1.\x1b[1C\x1b[38;2;177;185;249mYes,\x1b[1Cand\x1b[1Cbypass\x1b[39m\n' +
      '\x1b[3C\x1b[38;2;153;153;153m2.\x1b[1C\x1b[39mManually\x1b[1Capprove\n';
    expect(isAtUserChoice(raw)).toBe(true);
  });

  it('returns false after Esc dismisses the menu', () => {
    // After Esc, Claude renders a new idle prompt — last ❯ is now the idle prompt
    const oldMenu = '❯ 1. Option one\n  2. Option two\n';
    const postEsc = 'Plan mode cancelled.\n❯ ';
    expect(isAtUserChoice(oldMenu + postEsc)).toBe(false);
  });
});

describe('hasPermissionPrompt', () => {
  it('detects the known permission prompt copy', () => {
    expect(hasPermissionPrompt('Allow once\nDeny once\nAllow always\n')).toBe(true);
  });

  it('handles ANSI sequences in the prompt', () => {
    expect(hasPermissionPrompt('\x1b[32mAllow once\x1b[0m\nDeny once')).toBe(true);
  });

  it('returns false for unrelated output', () => {
    expect(hasPermissionPrompt('regular model output\nno permission prompt here')).toBe(false);
  });
});

describe('hasCodexPermissionPrompt', () => {
  it('detects the Codex approval menu header', () => {
    expect(hasCodexPermissionPrompt('Allow Codex to run `npm test`?\n')).toBe(true);
  });

  it('detects the "Yes, proceed" option label', () => {
    expect(hasCodexPermissionPrompt('❯ 1. Yes, proceed\n  2. No, and tell Codex what to do differently')).toBe(true);
  });

  it('detects the distinctive "No, and tell Codex" option', () => {
    expect(hasCodexPermissionPrompt('3. No, and tell Codex what to do differently\n')).toBe(true);
  });

  it('handles ANSI sequences in the prompt', () => {
    expect(hasCodexPermissionPrompt('\x1b[1mAllow Codex to run\x1b[0m `ls`?')).toBe(true);
  });

  it('does not match Claude permission wording', () => {
    expect(hasCodexPermissionPrompt('Allow once\nDeny once\nAllow always\n')).toBe(false);
  });

  it('returns false for unrelated output', () => {
    expect(hasCodexPermissionPrompt('regular codex output, no approval menu here')).toBe(false);
  });
});

describe('parseUserChoices', () => {
  it('parses numbered options from a menu', () => {
    const menu = `
❯ 1. Yes, and bypass permissions
  2. Yes, manually approve edits
  3. Type here to tell Claude what to change
`;
    const choices = parseUserChoices(menu);
    expect(choices).toEqual([
      { index: 1, text: 'Yes, and bypass permissions' },
      { index: 2, text: 'Yes, manually approve edits' },
      { index: 3, text: 'Type here to tell Claude what to change' },
    ]);
  });

  it('returns empty array when no menu found', () => {
    expect(parseUserChoices('❯ ')).toEqual([]);
    expect(parseUserChoices('no menu here')).toEqual([]);
    expect(parseUserChoices('')).toEqual([]);
  });

  it('handles two-option menus', () => {
    const menu = '❯ 1. Yes\n  2. No\n';
    const choices = parseUserChoices(menu);
    expect(choices).toHaveLength(2);
    expect(choices[0]).toEqual({ index: 1, text: 'Yes' });
    expect(choices[1]).toEqual({ index: 2, text: 'No' });
  });

  it('trims whitespace from option text', () => {
    const menu = '❯ 1.   padded text   \n';
    const choices = parseUserChoices(menu);
    expect(choices[0].text).toBe('padded text');
  });

  it('parses menu rendered with cursor-right sequences (CSI 1C)', () => {
    // Real-world buffer: Claude Code uses \x1b[1C between words instead of spaces
    const raw =
      '\x1b[38;2;177;185;249m❯\x1b[1C\x1b[38;2;153;153;153m1.\x1b[1C\x1b[38;2;177;185;249mYes,\x1b[1Cand\x1b[1Cbypass\x1b[1Cpermissions\x1b[39m\n' +
      '\x1b[3C\x1b[38;2;153;153;153m2.\x1b[1C\x1b[39mYes,\x1b[1Cmanually\x1b[1Capprove\x1b[1Cedits\n' +
      '\x1b[3C\x1b[38;2;153;153;153m3.\x1b[1C\x1b[39mNo,\x1b[1Crefine\x1b[1Cwith\x1b[1CUltraplan\n' +
      '\x1b[3C\x1b[38;2;153;153;153m4.\x1b[1CTell\x1b[1CClaude\x1b[1Cwhat\x1b[1Cto\x1b[1Cchange\x1b[39m\n';
    const choices = parseUserChoices(raw);
    expect(choices).toHaveLength(4);
    expect(choices[0]).toEqual({ index: 1, text: 'Yes, and bypass permissions' });
    expect(choices[1]).toEqual({ index: 2, text: 'Yes, manually approve edits' });
    expect(choices[3]).toEqual({ index: 4, text: 'Tell Claude what to change' });
  });

  it('captures options with empty text (hint/placeholder stripped)', () => {
    const menu = '❯ 1. Yes, and bypass permissions\n  2. Yes, manually approve edits\n  3. \n';
    const choices = parseUserChoices(menu);
    expect(choices).toHaveLength(3);
    expect(choices[2]).toEqual({ index: 3, text: '' });
  });

  it('captures options with whitespace-only text as empty', () => {
    const menu = '❯ 1. Accept\n  2.   \n';
    const choices = parseUserChoices(menu);
    expect(choices).toHaveLength(2);
    expect(choices[1]).toEqual({ index: 2, text: '' });
  });

  it('handles ANSI codes in the buffer', () => {
    const menu = '\x1b[32m❯\x1b[0m 1. Option A\n  2. Option B\n';
    const choices = parseUserChoices(menu);
    expect(choices).toHaveLength(2);
  });
});

describe('detectBlockingPrompt', () => {
  const menu = '❯ 1. Resume from summary\n  2. Resume full session\n';

  it.each([
    ['a Claude menu', menu, 'Waiting for your response'],
    ['a Codex menu', '› 1. Update now\n  2. Skip\n  Press enter to continue', 'Waiting for your response'],
    ['a Codex approval', '› 1. Yes, proceed (y)\n  2. No, and tell Codex what to do differently', 'Permission prompt detected'],
    ['a permission prompt without a cursor', 'Allow once\nDeny once', 'Permission prompt detected'],
  ])('finds %s', (_name, buffer, reason) => {
    expect(detectBlockingPrompt(buffer)).toBe(reason);
  });

  it.each([
    ['an empty terminal', ''],
    ['a menu that was answered', `${menu}\n❯ `],
    ['a numbered message sent to Codex', '› 1. fix this 2. test it\n• Done.'],
    ['a permission prompt that scrolled away', `Allow once\n${'x'.repeat(900)}`],
  ])('ignores %s', (_name, buffer) => {
    expect(detectBlockingPrompt(buffer)).toBeNull();
  });
});
