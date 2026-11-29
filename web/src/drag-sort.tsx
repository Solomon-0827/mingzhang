import { GripVertical } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";

type Axis = "vertical" | "horizontal";
type Point = { x: number; y: number };
type Target = { slot: number; index: number; side: "before" | "after" };
type VisibleTarget = Target & { line?: { left: number; top: number; width: number } };
type Drag = { id: string; pointerId: number; start: Point; list: HTMLElement };

function getTarget(list: HTMLElement, point: Point, axis: Axis): VisibleTarget | null {
  const bounds = list.getBoundingClientRect();
  if (point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom) return null;
  const rows = Array.from(list.children, item => item.getBoundingClientRect());
  const target = insertionTarget(rows, point, axis);
  if (!target || axis === "horizontal") return target;
  const row = rows[target.index];
  const edge = target.side === "before" ? row.top : row.bottom;
  return { ...target, line: {
    left: row.left,
    top: Math.max(bounds.top + 3, 3, Math.min(edge, bounds.bottom - 5, window.innerHeight - 5)),
    width: row.width,
  } };
}

export function insertionTarget(rows: DOMRect[], point: Point, axis: Axis): Target | null {
  if (!rows.length) return null;
  if (axis === "vertical") {
    const index = rows.findIndex(row => point.y < row.top + row.height / 2);
    return index < 0 ? { slot: rows.length, index: rows.length - 1, side: "after" }
      : { slot: index, index, side: "before" };
  }
  // Pick the closest wrapped row, then use the button midpoints within that row.
  const center = (row: DOMRect) => row.top + row.height / 2;
  const closest = rows.reduce<DOMRect | undefined>((best, row) =>
    !best || Math.abs(center(row) - point.y) < Math.abs(center(best) - point.y) ? row : best, undefined);
  if (!closest) return null;
  const rowIndices = rows.flatMap((row, index) =>
    center(closest) >= row.top && center(closest) <= row.bottom ? [index] : []);
  const before = rowIndices.find(index => point.x < rows[index].left + rows[index].width / 2);
  if (before !== undefined) return { slot: before, index: before, side: "before" };
  const last = rowIndices[rowIndices.length - 1];
  return { slot: last + 1, index: last, side: "after" };
}

export function useDragSort(items: string[], disabled: boolean, onMove: (from: number, to: number) => void, axis: Axis) {
  const active = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<(Point & { id: string; label: string; target: VisibleTarget | null }) | null>(null);
  const clear = () => {
    active.current = null;
    setPreview(null);
  };
  const previewing = preview !== null;
  useEffect(() => {
    if (!previewing) return;
    const updateSlot = () => {
      const drag = active.current;
      if (!drag) return;
      setPreview(current => current && { ...current, target: getTarget(drag.list, current, axis) });
    };
    window.addEventListener("scroll", updateSlot, true);
    window.addEventListener("resize", updateSlot);
    return () => {
      window.removeEventListener("scroll", updateSlot, true);
      window.removeEventListener("resize", updateSlot);
    };
  }, [axis, previewing]);
  const from = preview ? items.indexOf(preview.id) : -1;
  const target = preview?.target;
  const slot = target?.slot;
  const showMarker = !disabled && from >= 0 && slot != null && slot !== from && slot !== from + 1;
  return {
    marker: (index: number) => ({
      "data-sort-source": !disabled && index === from ? "" : undefined,
      "data-sort-insert": axis === "horizontal" && showMarker && target?.index === index ? target.side : undefined,
    }),
    preview: !disabled && preview && from >= 0 ? createPortal(
      <>{showMarker && target?.line && <div className="sort-drop-line" aria-hidden="true" style={target.line} />}
      <div className="sort-drag-preview" aria-hidden="true" style={{
        left: Math.max(8, Math.min(preview.x + 16, window.innerWidth - 236)),
        top: Math.max(8, Math.min(preview.y + 18, window.innerHeight - 48)),
      }}><GripVertical size={16} /><span>{preview.label}</span></div></>, document.body) : null,
    handle: (index: number, label: string) => ({
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (disabled || event.button !== 0 || !event.isPrimary) return;
        const list = axis === "vertical" ? event.currentTarget.closest("ul") : event.currentTarget.parentElement;
        if (!list) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        active.current = { id: items[index], pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, list };
      },
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        const drag = active.current;
        if (disabled || !drag || drag.pointerId !== event.pointerId) return;
        const { clientX: x, clientY: y } = event;
        if (!preview && Math.hypot(x - drag.start.x, y - drag.start.y) <= 4) return;
        if (axis === "vertical") {
          const { list } = drag;
          const bounds = list.getBoundingClientRect();
          if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
            if (y < bounds.top + 28) list.scrollTop -= 14;
            if (y > bounds.bottom - 28) list.scrollTop += 14;
          }
        }
        setPreview({ x, y, id: drag.id, label, target: getTarget(drag.list, { x, y }, axis) });
      },
      onPointerUp(event: PointerEvent<HTMLButtonElement>) {
        const drag = active.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        const inside = getTarget(drag.list, { x: event.clientX, y: event.clientY }, axis) !== null;
        const destination = preview?.target?.slot;
        clear();
        const start = items.indexOf(drag.id);
        if (disabled || start < 0 || !inside || destination == null) return;
        const end = destination > start ? destination - 1 : destination;
        if (start !== end) onMove(start, end);
      },
      onPointerCancel: clear,
      onLostPointerCapture: clear,
      onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
        if (event.key === "Escape" && active.current) {
          event.preventDefault();
          clear();
          return;
        }
        const offsets: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 };
        if (axis === "horizontal") Object.assign(offsets, { ArrowLeft: -1, ArrowRight: 1 });
        const offset = offsets[event.key];
        if (disabled || active.current || !event.altKey || !offset) return;
        event.preventDefault();
        const destination = index + offset;
        if (destination >= 0 && destination < items.length) onMove(index, destination);
      },
    }),
  };
}
