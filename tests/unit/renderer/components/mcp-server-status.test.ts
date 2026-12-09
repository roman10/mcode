import { describe, it, expect } from 'vitest';
import { describeMcpServer } from '../../../../src/renderer/components/Settings/mcp-server-status';

const prod = { devMode: false } as const;

describe('describeMcpServer', () => {
  it('hides the line when off and not running', () => {
    expect(describeMcpServer(false, { state: 'off', port: null, ...prod })).toBeNull();
    expect(describeMcpServer(false, null)).toBeNull();
  });

  it('shows the port and add command when running as configured', () => {
    const v = describeMcpServer(true, { state: 'running', port: 7532, ...prod })!;
    expect(v.text).toBe('Running on localhost:7532');
    expect(v.addCommand).toBe('claude mcp add --transport http mcode http://localhost:7532/mcp');
    expect(v.needsRestart).toBe(false);
  });

  it('offers a restart when the toggle and the server disagree', () => {
    expect(describeMcpServer(true, { state: 'off', port: null, ...prod })).toMatchObject({
      text: 'Starts after restart',
      needsRestart: true,
      addCommand: null,
    });
    expect(describeMcpServer(false, { state: 'running', port: 7532, ...prod })).toMatchObject({
      text: 'Stops after restart',
      needsRestart: true,
    });
  });

  it('reports listen failures', () => {
    const v = describeMcpServer(true, { state: 'error', port: null, error: 'listen EADDRINUSE', ...prod })!;
    expect(v.tone).toBe('error');
    expect(v.text).toContain('EADDRINUSE');
  });

  it('dev builds are always on, never ask for a restart', () => {
    const v = describeMcpServer(false, { state: 'running', port: 7533, devMode: true })!;
    expect(v.text).toContain('Always on in dev builds');
    expect(v.needsRestart).toBe(false);
    expect(v.addCommand).toContain(':7533/');
  });
});
