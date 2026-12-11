import { Component, createRef } from 'react';
import type { KeyboardEventHandler, ReactNode, RefObject } from 'react';
import { KANBAN_COLUMNS } from './kanban-utils';
import type { KanbanColumnId } from './kanban-utils';
import './kanban-transitions.css';

interface Props {
  boardRef: RefObject<HTMLDivElement | null>;
  sessionIdsByColumn: Record<KanbanColumnId, string[]>;
  onKeyDown: KeyboardEventHandler<HTMLDivElement>;
  children: ReactNode;
}

interface CardMove {
  sessionId: string;
  destination: KanbanColumnId;
  from: DOMRect | null;
}

interface Glide {
  card: HTMLElement;
  preview: HTMLElement;
  animation: Animation;
  destination: KanbanColumnId;
  to: DOMRect;
}

interface ArrivalCue {
  card: HTMLElement;
  target: HTMLElement;
  timer: number;
}

const GLIDE_MS = 200;
const CUE_MS = 700;

function visibility(rect: DOMRect, ...viewports: HTMLElement[]): 'full' | 'partial' | 'hidden' {
  let left = rect.left;
  let right = rect.right;
  let top = rect.top;
  let bottom = rect.bottom;
  for (const viewport of viewports) {
    const bounds = viewport.getBoundingClientRect();
    const viewportLeft = bounds.left + viewport.clientLeft;
    const viewportTop = bounds.top + viewport.clientTop;
    left = Math.max(left, viewportLeft);
    right = Math.min(right, viewportLeft + viewport.clientWidth);
    top = Math.max(top, viewportTop);
    bottom = Math.min(bottom, viewportTop + viewport.clientHeight);
  }
  if (left >= right || top >= bottom) return 'hidden';
  return left === rect.left && right === rect.right && top === rect.top && bottom === rect.bottom
    ? 'full'
    : 'partial';
}

class KanbanBoard extends Component<Props, Record<string, never>, CardMove[] | null> {
  private overlayRef = createRef<HTMLDivElement>();
  private glides = new Map<string, Glide>();
  private cues = new Map<string, ArrivalCue>();
  private motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  private resizeObserver = new ResizeObserver(() => this.finishShiftedGlides());

  componentDidMount(): void {
    this.motionPreference.addEventListener('change', this.finishGlides);
    if (this.props.boardRef.current) this.resizeObserver.observe(this.props.boardRef.current);
  }

  getSnapshotBeforeUpdate(previous: Props): CardMove[] | null {
    const board = this.props.boardRef.current;
    if (!board || previous.sessionIdsByColumn === this.props.sessionIdsByColumn) return null;

    // Measure the old DOM before React removes the card from its source column.
    const previousColumns = new Map<string, KanbanColumnId>();
    for (const { id } of KANBAN_COLUMNS) {
      for (const sessionId of previous.sessionIdsByColumn[id]) previousColumns.set(sessionId, id);
    }

    const moves: CardMove[] = [];
    for (const { id } of KANBAN_COLUMNS) {
      for (const sessionId of this.props.sessionIdsByColumn[id]) {
        const previousColumn = previousColumns.get(sessionId);
        if (!previousColumn || previousColumn === id) continue;

        const card = this.findCard(sessionId);
        const preview = this.glides.get(sessionId)?.preview;
        const from = (preview ?? card)?.getBoundingClientRect();
        const viewport = preview ? board : card?.parentElement;
        moves.push({
          sessionId,
          destination: id,
          from: from && viewport && visibility(from, board, viewport) === 'full' ? from : null,
        });
      }
    }
    return moves;
  }

  componentDidUpdate(_previous: Props, _state: Record<string, never>, moves: CardMove[] | null): void {
    for (const [sessionId, { card }] of this.cues) {
      if (!card.isConnected) this.clearCue(sessionId);
    }
    for (const { sessionId, destination, from } of moves ?? []) {
      this.stopGlide(sessionId);
      const board = this.props.boardRef.current;
      const overlay = this.overlayRef.current;
      const card = this.findCard(sessionId);
      const list = card?.parentElement;
      if (!board || !overlay) continue;
      if (!card || !list) {
        // No card to show: the destination is collapsed (Completed rail). Cue its header instead.
        this.markHeader(sessionId, destination);
        continue;
      }

      const to = card.getBoundingClientRect();
      if (from && !this.motionPreference.matches && visibility(to, board, list) === 'full'
        && (from.x !== to.x || from.y !== to.y)) {
        this.glideCard(sessionId, card, destination, from, to, overlay);
      } else {
        this.markDestination(sessionId, card, destination);
      }
    }
    this.finishShiftedGlides();
  }

  componentWillUnmount(): void {
    this.motionPreference.removeEventListener('change', this.finishGlides);
    this.resizeObserver.disconnect();
    for (const sessionId of this.glides.keys()) this.stopGlide(sessionId);
    for (const sessionId of this.cues.keys()) this.clearCue(sessionId);
  }

  private findCard(sessionId: string): HTMLElement | null | undefined {
    return this.props.boardRef.current?.querySelector<HTMLElement>(
      `[data-kanban-session="${CSS.escape(sessionId)}"]`,
    );
  }

  private glideCard(
    sessionId: string,
    card: HTMLElement,
    destination: KanbanColumnId,
    from: DOMRect,
    to: DOMRect,
    overlay: HTMLElement,
  ): void {
    // The overlay lets the card travel across independently clipped column lists.
    const bounds = overlay.getBoundingClientRect();
    const preview = card.cloneNode(true) as HTMLElement;
    preview.removeAttribute('data-kanban-session');
    Object.assign(preview.style, {
      position: 'absolute',
      left: `${to.x - bounds.x}px`,
      top: `${to.y - bounds.y}px`,
      width: `${to.width}px`,
    });
    overlay.append(preview);
    card.dataset.kanbanGliding = '';
    const animation = preview.animate([
      { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` },
      { transform: 'translate(0, 0)' },
    ], { duration: GLIDE_MS, easing: 'ease-out', fill: 'both' });
    this.glides.set(sessionId, { card, preview, animation, destination, to });
    animation.onfinish = () => this.finishGlide(sessionId);
  }

  private stopGlide(sessionId: string): Glide | undefined {
    const glide = this.glides.get(sessionId);
    if (!glide) return;
    this.glides.delete(sessionId);
    glide.animation.onfinish = null;
    glide.animation.cancel();
    glide.preview.remove();
    delete glide.card.dataset.kanbanGliding;
    return glide;
  }

  private finishGlide(sessionId: string, showCue = false): void {
    const glide = this.stopGlide(sessionId);
    if (glide?.card.isConnected && (showCue || glide.destination === 'needs-attention')) {
      this.markDestination(sessionId, glide.card, glide.destination);
    }
  }

  private finishGlides = (): void => {
    for (const sessionId of this.glides.keys()) this.finishGlide(sessionId, true);
  };

  private finishShiftedGlides(): void {
    for (const [sessionId, { card, to }] of this.glides) {
      const rect = card.getBoundingClientRect();
      if (rect.x !== to.x || rect.y !== to.y || rect.width !== to.width) {
        this.finishGlide(sessionId, true);
      }
    }
  }

  private markDestination(sessionId: string, card: HTMLElement, destination: KanbanColumnId): void {
    const board = this.props.boardRef.current;
    if (!board || !card.parentElement) return;
    const target = visibility(card.getBoundingClientRect(), board, card.parentElement) !== 'hidden'
      ? card
      : board.querySelector<HTMLElement>(`[data-kanban-header="${destination}"]`);
    if (!target || visibility(target.getBoundingClientRect(), board) === 'hidden') return;
    this.setCue(sessionId, card, target, destination);
  }

  private markHeader(sessionId: string, destination: KanbanColumnId): void {
    const board = this.props.boardRef.current;
    const header = board?.querySelector<HTMLElement>(`[data-kanban-header="${destination}"]`);
    if (!board || !header || visibility(header.getBoundingClientRect(), board) === 'hidden') return;
    // The header doubles as the cue's anchor: if it unmounts (rail expanded), the cue is dropped.
    this.setCue(sessionId, header, header, destination);
  }

  private setCue(sessionId: string, card: HTMLElement, target: HTMLElement, destination: KanbanColumnId): void {
    this.clearCue(sessionId);
    target.dataset.kanbanArrival = destination;
    const timer = window.setTimeout(() => this.clearCue(sessionId), CUE_MS);
    this.cues.set(sessionId, { card, target, timer });
  }

  private clearCue(sessionId: string): void {
    const cue = this.cues.get(sessionId);
    if (!cue) return;
    window.clearTimeout(cue.timer);
    this.cues.delete(sessionId);
    for (const { target } of this.cues.values()) {
      if (target === cue.target) return;
    }
    delete cue.target.dataset.kanbanArrival;
  }

  render(): React.JSX.Element {
    return (
      <div className="relative h-full w-full">
        <div
          ref={this.props.boardRef}
          data-kanban-board
          className="flex h-full w-full gap-3 p-3 overflow-x-auto outline-none"
          tabIndex={-1}
          onKeyDown={this.props.onKeyDown}
          onScrollCapture={this.finishGlides}
          onFocusCapture={this.finishGlides}
        >
          {this.props.children}
        </div>
        <div ref={this.overlayRef} className="pointer-events-none absolute inset-0 overflow-hidden" inert aria-hidden="true" />
      </div>
    );
  }
}

export default KanbanBoard;
