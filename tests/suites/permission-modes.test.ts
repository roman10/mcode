import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { CLAUDE_PERMISSION_MODES } from '../../src/shared/constants';

let claudeAvailable = false;
try { execSync('which claude', { timeout: 5000 }); claudeAvailable = true; } catch { /* not installed */ }

describe('permission modes', () => {
  it.skipIf(!claudeAvailable)('PERMISSION_MODES matches Claude CLI allowed choices', () => {
    // Run claude with an invalid mode to get the "Allowed choices" error
    let stderr: string;
    try {
      execSync('claude --permission-mode __invalid__ 2>&1', {
        encoding: 'utf-8',
        timeout: 10_000,
      });
      // If it somehow succeeds, skip this test
      return;
    } catch (err) {
      stderr = (err as { stdout?: string }).stdout ?? '';
      if (!stderr) {
        stderr = (err as { stderr?: string }).stderr ?? '';
      }
    }

    // Parse: "Allowed choices are acceptEdits, bypassPermissions, default, dontAsk, plan, auto."
    const match = stderr.match(/Allowed choices are ([^.]+)\./);
    expect(match, `Could not parse allowed choices from: ${stderr}`).toBeTruthy();

    const cliModes = match![1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    // The CLI lists `manual` as an alias of `default` (documented: code.claude.com/docs/en/permission-modes).
    // mcode models that mode once, as 'default' — the spelling every CLI version accepts.
    // Older CLIs list 'default' itself; newer ones accept it unlisted. Normalise both to 'default'.
    const cliCanonical = [...new Set(cliModes.map((m) => (m === 'manual' ? 'default' : m)))];
    // 'default' may be unlisted on newer CLIs, so it is not required to appear in the CLI output.
    const cliNonDefault = cliCanonical.filter((m) => m !== 'default');

    const ourModes = new Set(CLAUDE_PERMISSION_MODES);
    const cliSet = new Set(cliCanonical);

    // Check we aren't missing any CLI modes
    for (const mode of cliNonDefault) {
      expect(ourModes.has(mode as typeof CLAUDE_PERMISSION_MODES[number]),
        `CLI has mode "${mode}" that is missing from CLAUDE_PERMISSION_MODES`,
      ).toBe(true);
    }

    // 'default' (a.k.a. manual) must stay offered
    expect(ourModes.has('default')).toBe(true);

    // Check we don't have extra modes the CLI doesn't support
    for (const mode of CLAUDE_PERMISSION_MODES.filter((m) => m !== 'default')) {
      expect(cliSet.has(mode),
        `CLAUDE_PERMISSION_MODES has "${mode}" that is not in CLI allowed choices`,
      ).toBe(true);
    }
  });

  it.skipIf(!claudeAvailable)('--enable-auto-mode is a recognized CLI flag', () => {
    // The flag must be recognized by the CLI (may fail for auth/plan reasons, but not as "unknown option")
    let output = '';
    try {
      execSync('claude --enable-auto-mode --help 2>&1', { encoding: 'utf-8', timeout: 10_000 });
    } catch (err) {
      output = (err as { stdout?: string }).stdout ?? '';
      if (!output) output = (err as { stderr?: string }).stderr ?? '';
    }
    expect(output).not.toMatch(/unknown option|invalid option/i);
  });
});
