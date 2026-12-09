import { describe, expect, it } from 'vitest';
import { externalTerminalLink } from '../../src/shared/terminal-link';

describe('terminal link destinations', () => {
  it.each([
    ['https://example.com/report?q=1#chart', 'https://example.com/report?q=1#chart'],
    ['file:///tmp/my%20mock.html#chart', 'file:///tmp/my%20mock.html#chart'],
    ['/tmp/My mock #1.HTML', 'file:///tmp/My%20mock%20%231.HTML'],
  ])('resolves %s', (input, expected) => {
    expect(externalTerminalLink(input)?.href).toBe(expected);
  });

  it.each(['relative.html', 'javascript:alert(1)', 'file://server/mock.html',
    'file:///tmp/run.command', '//server/mock.html', 'file:///tmp/a%2fb.html',
  ])('keeps %s copy-only', input => {
    expect(externalTerminalLink(input)).toBeNull();
  });
});
