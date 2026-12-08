// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ActivityLine from '../../../../src/renderer/components/shared/ActivityLine';
import type { SessionInfo, ToolActivity } from '../../../../src/shared/types';

afterEach(cleanup);

type ActivitySession = Pick<SessionInfo, 'status' | 'lastActivity' | 'lastTool'>;

function renderLine(session: Partial<ActivitySession>, props: { testId?: string; className?: string } = {}) {
  return render(
    <ActivityLine
      session={{ status: 'active', lastActivity: null, lastTool: null, ...session }}
      {...props}
    />,
  );
}

const running: ToolActivity = { verb: 'Run', target: 'pnpm test partner', state: 'running' };

describe('ActivityLine', () => {
  it('renders a muted verb and the target in the mono chip, with the full text in title', () => {
    renderLine({ lastActivity: running });
    const line = screen.getByTestId('session-activity');
    expect(line.getAttribute('title')).toBe('Run pnpm test partner');
    expect(line.dataset.activityText).toBe('Run pnpm test partner');
    expect(line.dataset.activityState).toBe('running');
    expect(line.className).toContain('min-w-0');

    const verb = screen.getByText('Run');
    expect(verb.className).toContain('text-text-muted');
    expect(verb.className).toContain('shrink-0');

    const chip = screen.getByText('pnpm test partner');
    expect(chip.className).toContain('font-mono');
    expect(chip.className).toContain('bg-bg-primary');
    // Sets its own colour: hosts such as the tile header set none, so it would inherit a dark default.
    expect(chip.className).toContain('text-text-secondary');
    expect(chip.className).toContain('truncate');
    expect(chip.className).toContain('min-w-0');
    expect(chip.className).not.toContain('shrink-0');
  });

  it('says a settled activity is done (title) without a visible marker', () => {
    renderLine({ lastActivity: { ...running, state: 'done' } });
    const line = screen.getByTestId('session-activity');
    expect(line.getAttribute('title')).toBe('Run pnpm test partner · done');
    expect(line.dataset.activityState).toBe('done');
    expect(screen.queryByText('failed')).toBeNull();
  });

  it('shows a visible failed marker in the danger colour', () => {
    renderLine({ lastActivity: { ...running, state: 'failed' } });
    const marker = screen.getByText('failed');
    expect(marker.className).toContain('text-danger');
    expect(marker.className).toContain('shrink-0');
    expect(screen.getByTestId('session-activity').getAttribute('title')).toBe('Run pnpm test partner · failed');
  });

  it('omits the verb for MCP / unknown tools and keeps the chip', () => {
    renderLine({ lastActivity: { verb: '', target: 'playwright · browser_click', state: 'running' } });
    expect(screen.getByTestId('session-activity').children).toHaveLength(1);
    expect(screen.getByText('playwright · browser_click').className).toContain('font-mono');
  });

  it('falls back to the bare last tool for old rows', () => {
    renderLine({ lastTool: 'Bash' });
    expect(screen.getByText('Bash').className).toContain('font-mono');
  });

  it('renders nothing without activity or once the session ended', () => {
    const { container } = renderLine({});
    expect(container.innerHTML).toBe('');
    cleanup();
    const ended = renderLine({ status: 'ended', lastActivity: running, lastTool: 'Bash' });
    expect(ended.container.innerHTML).toBe('');
  });

  it('accepts a test id and extra classes from the host', () => {
    renderLine({ lastActivity: running }, { testId: 'tile-activity', className: 'hidden @xl:flex' });
    expect(screen.getByTestId('tile-activity').className).toContain('@xl:flex');
  });
});
