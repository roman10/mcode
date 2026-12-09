import { describe, expect, it } from 'vitest';
import { resolveCodexLabel } from '../../../src/main/session/codex-terminal-link';

const label = 'Open the interactive before-and-after HTML mock';
const cwd = '/workspace';

describe('Codex terminal document links', () => {
  it('resolves a displayed label to the local HTML document', () => {
    const messages = [`See [${label}](<previews/Before and After (2).html>).`];
    expect(resolveCodexLabel(messages, label, cwd)).toBe('/workspace/previews/Before and After (2).html');
    expect(resolveCodexLabel(messages, 'before-and-after HTML mock', cwd)).toBe('/workspace/previews/Before and After (2).html');
  });

  it('skips code examples and preserves an encoded file URL', () => {
    const url = 'file:///tmp/mock%202.html#chart';
    const messages = [`\`\`\`md\n[${label}](old.html)\n\`\`\`\n\n[${label}](${url})`];
    expect(resolveCodexLabel(messages, label, cwd)).toBe(url);
  });

  it('keeps URL fragments and queries separate from the local filename', () => {
    const messages = ['[View](previews/a%23b.html?mode=wide#chart)'];
    expect(resolveCodexLabel(messages, 'View', cwd)).toBe('file:///workspace/previews/a%23b.html?mode=wide#chart');
  });

  it('matches the rendered label with inline formatting and Markdown escapes', () => {
    const messages = ['[Open **the** `HTML` mock](previews/mock\\(2\\).html)'];
    expect(resolveCodexLabel(messages, 'Open the HTML mock', cwd)).toBe('/workspace/previews/mock(2).html');
  });

  it('requires a unique destination for the visible label', () => {
    expect(resolveCodexLabel(['[Mock](a.html)', '[Mock](b.html)'], 'Mock', cwd)).toBeNull();
    expect(resolveCodexLabel(['No links here'], 'Mock', cwd)).toBeNull();
  });
});
