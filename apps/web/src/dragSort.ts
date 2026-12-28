import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";

export type RowBox = { top: number; height: number };

const MOVE_PX = 5;
const EDGE_PX = 40;
const MAX_STEP_PX = 12;

/** The row position a dragged row lands on: the highest row below it whose midpoint it has passed, or the lowest row above. */
export function dropIndex(rows: RowBox[], from: number, dy: number): number {
  const dragged = rows[from];
  if (!dragged) return from;
  const top = dragged.top + dy;
  const bottom = dragged.top + dragged.height + dy;
  if (dy > 0) {
    let to = from;
    for (let i = from + 1; i < rows.length; i++) {
      const r = rows[i]!;
      if (r.top + r.height / 2 < bottom) to = i;
    }
    return to;
  }
  if (dy < 0) {
    for (let i = 0; i < from; i++) {
      const r = rows[i]!;
      if (r.top + r.height / 2 > top) return i;
    }
  }
  return from;
}

type Listeners = { move: (e: PointerEvent) => void; up: (e: PointerEvent) => void; cancel: () => void; key: (e: KeyboardEvent) => void };

type Session = {
  pointerId: number;
  index: number;
  startY: number;
  started: boolean;
  lastY: number;
  scroller: HTMLElement | null;
  scrollStart: number;
  /** Row boxes at the drag start, and the config index of each row in order. */
  rows: RowBox[];
  ids: number[];
  gap: number;
  size: number;
  raf: number;
  to: number;
  dy: number;
  listeners: Listeners;
};

export type DragState = { from: number; to: number; dy: number; size: number };

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const overflow = getComputedStyle(p).overflowY;
    if (overflow === "auto" || overflow === "scroll" || overflow === "overlay") return p;
  }
  return null;
}

/**
 * Reorders the rows of a list by dragging with pointer events; touch and pen start only from `.bg-grip`.
 * `onDrop` gets the config indexes of the row and its drop place, and runs only when the order changed.
 */
export function useDragSort(
  list: { current: HTMLElement | null },
  onDrop: (from: number, to: number) => void,
  /** A sticky element above the list; while it is stuck, the top edge zone starts below it. */
  topEdge?: { current: HTMLElement | null },
) {
  const [drag, setDrag] = useState<DragState>();
  const session = useRef<Session | null>(null);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  const end = useCallback(() => {
    const s = session.current;
    if (!s) return;
    cancelAnimationFrame(s.raf);
    removeEventListener("pointermove", s.listeners.move);
    removeEventListener("pointerup", s.listeners.up);
    removeEventListener("pointercancel", s.listeners.cancel);
    removeEventListener("blur", s.listeners.cancel);
    removeEventListener("keydown", s.listeners.key, true);
    session.current = null;
    setDrag(undefined);
  }, []);

  useEffect(() => end, [end]);

  const update = useCallback(() => {
    const s = session.current;
    if (!s) return;
    const scrolled = s.scroller ? s.scroller.scrollTop - s.scrollStart : 0;
    s.dy = s.lastY - s.startY + scrolled;
    const pos = dropIndex(s.rows, s.ids.indexOf(s.index), s.dy);
    s.to = s.ids[pos] ?? s.index;
    setDrag({ from: s.index, to: s.to, dy: s.dy, size: s.size });
  }, []);

  /** Scrolls while the pointer sits in the edge zone, faster the closer it is to the edge. */
  const step = useCallback(() => {
    const s = session.current;
    if (!s) return;
    if (s.scroller) {
      const r = s.scroller.getBoundingClientRect();
      const head = topEdge?.current?.getBoundingClientRect();
      const top = head && head.top <= r.top + 1 ? Math.max(r.top, head.bottom) : r.top;
      let speed = 0;
      if (s.lastY - top < EDGE_PX) speed = (-MAX_STEP_PX * (EDGE_PX - (s.lastY - top))) / EDGE_PX;
      else if (r.bottom - s.lastY < EDGE_PX) speed = (MAX_STEP_PX * (EDGE_PX - (r.bottom - s.lastY))) / EDGE_PX;
      if (speed) {
        s.scroller.scrollTop += speed;
        update();
      }
    }
    s.raf = requestAnimationFrame(step);
  }, [update, topEdge]);

  const begin = (s: Session) => {
    const els = Array.from(list.current?.querySelectorAll<HTMLElement>("li[data-index]") ?? []);
    s.ids = els.map((el) => Number(el.dataset.index));
    s.rows = els.map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, height: r.height };
    });
    s.gap = s.rows.length > 1 ? s.rows[1]!.top - (s.rows[0]!.top + s.rows[0]!.height) : 0;
    s.size = s.rows[s.ids.indexOf(s.index)]?.height ?? 0;
    s.scroller = scrollParent(list.current);
    s.scrollStart = s.scroller?.scrollTop ?? 0;
    s.started = true;
    s.raf = requestAnimationFrame(step);
    update();
  };

  const onPointerDown = (e: ReactPointerEvent<Element>, index: number) => {
    if (!e.isPrimary || session.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = e.target as Element;
    if (target.closest(".bg-icon, .bg-move, .bg-play, .bg-part")) return;
    if (e.pointerType !== "mouse" && !target.closest(".bg-grip")) return;
    const s: Session = {
      pointerId: e.pointerId,
      index,
      startY: e.clientY,
      started: false,
      lastY: e.clientY,
      scroller: null,
      scrollStart: 0,
      rows: [],
      ids: [],
      gap: 0,
      size: 0,
      raf: 0,
      to: index,
      dy: 0,
      listeners: {
        move: (ev) => {
          if (ev.pointerId !== s.pointerId) return;
          s.lastY = ev.clientY;
          if (!s.started) {
            if (Math.abs(ev.clientY - s.startY) < MOVE_PX) return;
            begin(s);
          }
          update();
        },
        up: (ev) => {
          if (ev.pointerId !== s.pointerId) return;
          if (s.started) {
            if (s.to !== s.index) onDropRef.current(s.index, s.to);
            // The click that ends a real drag must not reach the thumbnail's preview.
            const swallow = (c: MouseEvent) => {
              c.stopPropagation();
              c.preventDefault();
            };
            addEventListener("click", swallow, { capture: true, once: true });
            setTimeout(() => removeEventListener("click", swallow, { capture: true }), 0);
          }
          end();
        },
        cancel: () => end(),
        key: (ev) => {
          if (!s.started || ev.key !== "Escape") return;
          ev.stopPropagation();
          ev.preventDefault();
          end();
        },
      },
    };
    session.current = s;
    addEventListener("pointermove", s.listeners.move);
    addEventListener("pointerup", s.listeners.up);
    addEventListener("pointercancel", s.listeners.cancel);
    addEventListener("blur", s.listeners.cancel);
    addEventListener("keydown", s.listeners.key, true);
  };

  const rowStyle = (index: number): CSSProperties | undefined => {
    if (!drag) return undefined;
    if (index === drag.from) return { transform: `translateY(${drag.dy}px)`, zIndex: 1 };
    const s = session.current;
    if (!s?.started) return undefined;
    const pos = s.ids.indexOf(index);
    const fromPos = s.ids.indexOf(drag.from);
    const toPos = s.ids.indexOf(drag.to);
    const shift = drag.size + s.gap;
    if (fromPos < toPos && pos > fromPos && pos <= toPos) return { transform: `translateY(${-shift}px)` };
    if (toPos < fromPos && pos >= toPos && pos < fromPos) return { transform: `translateY(${shift}px)` };
    return undefined;
  };

  return { drag, onPointerDown, rowStyle };
}
