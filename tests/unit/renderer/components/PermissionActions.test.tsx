// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PermissionActions from '../../../../src/renderer/components/shared/PermissionActions';
import { usePermissionStore } from '../../../../src/renderer/stores/permission-store';
import { PERMISSION_BUTTON_ARM_MS } from '../../../../src/shared/constants';
import type { PendingPermission } from '../../../../src/shared/types';

const request: PendingPermission = {
  requestId: 'req-1', sessionId: 's1', toolName: 'Bash', summary: 'Run ls', toolInput: { command: 'ls' },
  tooLarge: false, inputBytes: 16, toolUseId: null, cwd: '/repo', createdAt: '2026-01-01T00:00:00.000Z',
};

let respond: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  respond = vi.fn(() => new Promise(() => {}));
  (window as unknown as { mcode: unknown }).mcode = { permissions: { respond } };
  usePermissionStore.setState({ bySession: { s1: [request] }, sending: {}, notices: {} });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderActions(props: Partial<Parameters<typeof PermissionActions>[0]> = {}, onParentClick = vi.fn(), onParentDouble = vi.fn()) {
  render(
    <div onClick={onParentClick} onDoubleClick={onParentDouble}>
      <PermissionActions request={request} allow size="card" {...props} />
    </div>,
  );
  return { onParentClick, onParentDouble };
}

function arm(): void {
  act(() => { vi.advanceTimersByTime(PERMISSION_BUTTON_ARM_MS); });
}

describe('PermissionActions', () => {
  it('renders real, Tab-reachable buttons', () => {
    renderActions();
    const allow = screen.getByRole('button', { name: 'Allow Bash' });
    const deny = screen.getByRole('button', { name: 'Deny Bash' });
    for (const button of [allow, deny]) {
      expect(button.tagName).toBe('BUTTON');
      expect(button.getAttribute('type')).toBe('button');
      expect(button.tabIndex).toBe(0);
    }
    expect(screen.queryByTestId('permission-open')).toBeNull();
  });

  it('omits Allow when it is not offered and shows Open to review instead', () => {
    const onOpen = vi.fn();
    const { onParentClick } = renderActions({ allow: false, onOpen });
    expect(screen.queryByRole('button', { name: /Allow/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open to review' }));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onParentClick).not.toHaveBeenCalled();
  });

  it('ignores clicks right after the request appears (layout-shift protection)', () => {
    const { onParentClick } = renderActions();
    const allow = screen.getByRole('button', { name: 'Allow Bash' });
    expect(allow.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('permission-actions').dataset.armed).toBe('false');
    fireEvent.click(allow);
    expect(respond).not.toHaveBeenCalled();
    expect(onParentClick).not.toHaveBeenCalled();

    arm();
    expect(allow.getAttribute('aria-disabled')).toBeNull();
    expect(screen.getByTestId('permission-actions').dataset.armed).toBe('true');
  });

  it('sends the decision once armed, then disables both and shows progress', () => {
    const { onParentClick, onParentDouble } = renderActions();
    arm();
    fireEvent.click(screen.getByRole('button', { name: 'Allow Bash' }));
    expect(respond).toHaveBeenCalledWith('s1', 'req-1', 'allow');
    expect(onParentClick).not.toHaveBeenCalled();

    const allow = screen.getByRole('button', { name: 'Allow Bash' }) as HTMLButtonElement;
    const deny = screen.getByRole('button', { name: 'Deny Bash' }) as HTMLButtonElement;
    expect(allow.textContent).toBe('Allowing…');
    expect(allow.getAttribute('aria-busy')).toBe('true');
    expect(allow.disabled).toBe(true);
    expect(deny.disabled).toBe(true);
    fireEvent.click(deny);
    fireEvent.doubleClick(deny);
    expect(respond).toHaveBeenCalledTimes(1);
    expect(onParentDouble).not.toHaveBeenCalled();
  });

  it('Deny sends deny', () => {
    renderActions();
    arm();
    fireEvent.click(screen.getByRole('button', { name: 'Deny Bash' }));
    expect(respond).toHaveBeenCalledWith('s1', 'req-1', 'deny');
    expect(screen.getByRole('button', { name: 'Deny Bash' }).textContent).toBe('Denying…');
  });

  it('re-arms for a different request', () => {
    const { rerender } = render(<PermissionActions request={request} allow size="banner" />);
    arm();
    rerender(<PermissionActions request={{ ...request, requestId: 'req-2' }} allow size="banner" />);
    expect(screen.getByTestId('permission-actions').dataset.armed).toBe('false');
  });
});
