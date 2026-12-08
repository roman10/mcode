// @vitest-environment happy-dom
import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ContextMenu, { type MenuItem } from '../../../../src/renderer/components/shared/ContextMenu';

afterEach(cleanup);

const items: MenuItem[] = [
  { label: 'First', action: 'first', shortcut: '⌘1' },
  { label: 'Disabled', action: 'disabled', enabled: false },
  { label: '', action: 'sep', separator: true },
  { label: 'Last', action: 'last', danger: true },
];

function renderMenu(props: Partial<React.ComponentProps<typeof ContextMenu>> = {}) {
  const onAction = vi.fn();
  const onClose = vi.fn();
  render(
    <ContextMenu items={items} position={{ x: 10, y: 10 }} onAction={onAction} onClose={onClose} {...props} />,
  );
  return { onAction, onClose };
}

describe('ContextMenu semantics', () => {
  it('exposes menu / menuitem / separator roles and an accessible name', () => {
    renderMenu({ ariaLabel: 'Tile actions' });
    const menu = screen.getByRole('menu', { name: 'Tile actions' });
    expect(menu.getAttribute('aria-orientation')).toBe('vertical');
    expect(screen.getAllByRole('menuitem').map((el) => el.dataset.action)).toEqual(['first', 'disabled', 'last']);
    expect(screen.getByRole('separator')).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Disabled/ }).getAttribute('aria-disabled')).toBe('true');
  });

  it('renders shortcuts and marks danger items', () => {
    renderMenu();
    expect(screen.getByText('⌘1')).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Last/ }).className).toContain('text-danger');
  });

  it('keeps the default test id and accepts an override plus an id', () => {
    renderMenu({ testId: 'tile-overflow-menu', id: 'menu-1' });
    const menu = screen.getByTestId('tile-overflow-menu');
    expect(menu.id).toBe('menu-1');
  });
});

describe('ContextMenu keyboard', () => {
  it('does not move focus unless autoFocus is set (right-click menus keep focus)', () => {
    renderMenu();
    expect(document.activeElement).toBe(document.body);
  });

  it('autoFocus focuses the first enabled item and arrows skip disabled items', () => {
    renderMenu({ autoFocus: true });
    const first = screen.getByRole('menuitem', { name: /First/ });
    const last = screen.getByRole('menuitem', { name: /Last/ });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: 'Home' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'End' });
    expect(document.activeElement).toBe(last);
  });

  it('Tab closes the menu', () => {
    const { onClose } = renderMenu({ autoFocus: true });
    fireEvent.keyDown(screen.getByRole('menuitem', { name: /First/ }), { key: 'Tab' });
    expect(onClose).toHaveBeenCalled();
  });

  it('restores focus to the trigger on unmount when autoFocus is set', () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    const triggerRef = createRef<HTMLElement>() as React.MutableRefObject<HTMLElement | null>;
    triggerRef.current = trigger;
    const { unmount } = render(
      <ContextMenu items={items} position={{ x: 0, y: 0 }} onAction={vi.fn()} onClose={vi.fn()}
        autoFocus triggerRef={triggerRef} />,
    );
    expect(document.activeElement).not.toBe(trigger);
    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('ignores outside pointerdown on the trigger so the trigger can toggle it closed itself', () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    const triggerRef = { current: trigger as HTMLElement | null };
    const onClose = vi.fn();
    render(
      <ContextMenu items={items} position={{ x: 0, y: 0 }} onAction={vi.fn()} onClose={onClose} triggerRef={triggerRef} />,
    );
    fireEvent.pointerDown(trigger);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
    trigger.remove();
  });

  it('activating an item runs the action then closes', () => {
    const { onAction, onClose } = renderMenu({ autoFocus: true });
    fireEvent.click(screen.getByRole('menuitem', { name: /Last/ }));
    expect(onAction).toHaveBeenCalledWith('last');
    expect(onClose).toHaveBeenCalled();
  });
});
