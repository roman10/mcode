// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionAttentionLevel, SessionStatus } from '../../../../src/shared/types';
import StatusBadge from '../../../../src/renderer/components/Sidebar/StatusBadge';
import StatusGlyph from '../../../../src/renderer/components/Sidebar/StatusGlyph';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderBadge(
  status: SessionStatus,
  attentionLevel: SessionAttentionLevel = 'none',
  attentionReason: string | null = null,
): HTMLElement {
  render(
    <TooltipProvider>
      <StatusBadge status={status} attentionLevel={attentionLevel} attentionReason={attentionReason} />
    </TooltipProvider>,
  );
  return screen.getByRole('img');
}

describe('StatusBadge', () => {
  it.each([
    ['waiting', 'none', 'attention'],
    ['active', 'action', 'attention'],
    ['active', 'none', 'working'],
    ['starting', 'none', 'starting'],
    ['idle', 'none', 'ready'],
    ['detached', 'none', 'detached'],
    ['ended', 'none', 'ended'],
  ] as const)('draws %s (%s attention) as the %s glyph', (status, attention, glyph) => {
    const badge = renderBadge(status, attention);
    expect(badge.getAttribute('data-status-glyph')).toBe(glyph);
    expect(badge.querySelector('svg')).not.toBeNull();
  });

  it('gives each glyph a distinct shape, not just a different colour', () => {
    const shapes = (['attention', 'working', 'ready', 'scheduled', 'ended'] as const).map((kind) => {
      const { container, unmount } = render(<StatusGlyph kind={kind} />);
      const markup = container.querySelector('svg')!.innerHTML.replace(/class="[^"]*"/g, '');
      unmount();
      return markup;
    });
    expect(new Set(shapes).size).toBe(shapes.length);
  });

  it('names the glyph with the status and the attention reason', () => {
    const badge = renderBadge('waiting', 'action', 'Permission: Bash');
    expect(badge.getAttribute('aria-label')).toBe('Waiting for you — Permission: Bash');
  });

  it('names a plain status without attention', () => {
    expect(renderBadge('active').getAttribute('aria-label')).toBe('Working');
    cleanup();
    expect(renderBadge('idle').getAttribute('aria-label')).toBe('Ready');
    cleanup();
    expect(renderBadge('ended').getAttribute('aria-label')).toBe('Ended');
  });

  it('mentions info-level attention without a reason', () => {
    expect(renderBadge('idle', 'info').getAttribute('aria-label')).toBe('Ready (info attention)');
  });

  it('spins working glyphs but stops for reduced motion', () => {
    const svg = renderBadge('active').querySelector('svg')!;
    expect(svg.getAttribute('class')).toContain('animate-spin');
    expect(svg.getAttribute('class')).toContain('motion-reduce:animate-none');
  });

  it('does not spin finished or waiting glyphs', () => {
    expect(renderBadge('idle').querySelector('svg')!.getAttribute('class') ?? '').not.toContain('animate-spin');
    cleanup();
    expect(renderBadge('waiting').querySelector('svg')!.getAttribute('class') ?? '').not.toContain('animate-spin');
  });

  it('drops the infinite pulse ring', () => {
    const badge = renderBadge('waiting', 'action');
    expect(badge.outerHTML).not.toContain('animate-pulse');
    expect(badge.className).not.toContain('ring-');
  });

  it('plays a one-shot emphasis when action attention arrives', () => {
    const animate = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true });
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    const { rerender } = render(
      <TooltipProvider><StatusBadge status="active" attentionLevel="none" /></TooltipProvider>,
    );
    expect(animate).not.toHaveBeenCalled();
    act(() => rerender(<TooltipProvider><StatusBadge status="active" attentionLevel="action" /></TooltipProvider>));
    expect(animate).toHaveBeenCalledOnce();
    const [, options] = animate.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
    expect(options.iterations ?? 1).toBe(1);
    act(() => rerender(<TooltipProvider><StatusBadge status="waiting" attentionLevel="action" /></TooltipProvider>));
    expect(animate).toHaveBeenCalledOnce();
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
  });

  it('skips the emphasis when the user prefers reduced motion', () => {
    const animate = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true });
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    renderBadge('waiting', 'action');
    expect(animate).not.toHaveBeenCalled();
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
  });

  it('keeps the md size larger than sm', () => {
    const { container } = render(
      <TooltipProvider>
        <StatusBadge status="idle" attentionLevel="none" />
        <StatusBadge status="idle" attentionLevel="none" size="md" />
      </TooltipProvider>,
    );
    const [sm, md] = [...container.querySelectorAll('svg')].map((svg) => Number(svg.getAttribute('width')));
    expect(md).toBeGreaterThan(sm);
  });

  it.each([
    ['idle', 'none', 'Scheduled', 'scheduled'],
    ['ended', 'none', 'Scheduled (ended)', 'scheduled'],
    ['detached', 'none', 'Scheduled (detached)', 'scheduled'],
    ['active', 'none', 'Working', 'working'],
    ['idle', 'action', 'Needs you', 'attention'],
  ] as const)('names a scheduled %s session with %s attention "%s"', (status, attentionLevel, label, glyph) => {
    render(<TooltipProvider><StatusBadge status={status} attentionLevel={attentionLevel} scheduled /></TooltipProvider>);
    expect(screen.getByRole('img', { name: label }).getAttribute('data-status-glyph')).toBe(glyph);
  });
});
