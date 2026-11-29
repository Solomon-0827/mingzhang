import { GripVertical } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";

type Axis = "vertical" | "horizontal";
type Point = { x: number; y: number };
type Drag = { id: string; pointerId: number; start: Point };

export function insertionSlot(rows: DOMRect[], point: Point, axis: Axis) {
  if (axis === "vertical") {
    const index = rows.findIndex(row => point.y < row.top + row.height / 2);
    return index < 0 ? rows.length : index;
  }
  // Pick the closest wrapped row, then use the button midpoints within that row.
  const center = (row: DOMRect) => row.top + row.height / 2;
  const closest = rows.reduce<DOMRect | undefined>((best, row) =>
    !best || Math.abs(center(row) - point.y) < Math.abs(center(best) - point.y) ? row : best, undefined);
  if (!closest) return 0;
  const rowIndices = rows.flatMap((row, index) =>
    center(closest) >= row.top && center(closest) <= row.bottom ? [index] : []);
  return rowIndices.find(index => point.x < rows[index].left + rows[index].width / 2)
    ?? rowIndices[rowIndices.length - 1] + 1;
}

export function useDragSort(items: string[], disabled: boolean, onMove: (from: number, to: number) => void, axis: Axis) {
  const active = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<(Point & { id: string; label: string; slot: number | null }) | null>(null);
  const clear = () => {
    active.current = null;
    setPreview(null);
  };
  const getSlot = (event: PointerEvent<HTMLButtonElement>) => {
    const list = axis === "vertical" ? event.currentTarget.closest("ul") : event.currentTarget.parentElement;
    if (!list) return null;
    const bounds = list.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
    return insertionSlot(Array.from(list.children, item => item.getBoundingClientRect()), { x, y }, axis);
  };
  const from = preview ? items.indexOf(preview.id) : -1;
  const slot = preview?.slot;
  const showMarker = !disabled && from >= 0 && slot != null && slot !== from && slot !== from + 1;
  return {
    marker: (index: number) => ({
      "data-sort-source": !disabled && index === from ? "" : undefined,
      "data-sort-insert": showMarker
        ? (slot! > from ? (index === slot! - 1 ? "after" : undefined) : (index === slot ? "before" : undefined))
        : undefined,
    }),
    preview: !disabled && preview && from >= 0 ? createPortal(
      <div className="sort-drag-preview" aria-hidden="true" style={{
        left: Math.max(8, Math.min(preview.x + 16, window.innerWidth - 236)),
        top: Math.max(8, Math.min(preview.y + 18, window.innerHeight - 48)),
      }}><GripVertical size={16} /><span>{preview.label}</span></div>, document.body) : null,
    handle: (index: number, label: string) => ({
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (disabled || event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        active.current = { id: items[index], pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY } };
      },
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        const drag = active.current;
        if (disabled || !drag || drag.pointerId !== event.pointerId) return;
        const { clientX: x, clientY: y } = event;
        if (!preview && Math.hypot(x - drag.start.x, y - drag.start.y) <= 4) return;
        if (axis === "vertical") {
          const list = event.currentTarget.closest("ul")!;
          const bounds = list.getBoundingClientRect();
          if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
            if (y < bounds.top + 28) list.scrollTop -= 14;
            if (y > bounds.bottom - 28) list.scrollTop += 14;
          }
        }
        setPreview({ x, y, id: drag.id, label, slot: getSlot(event) });
      },
      onPointerUp(event: PointerEvent<HTMLButtonElement>) {
        const drag = active.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        const destination = getSlot(event);
        clear();
        const start = items.indexOf(drag.id);
        if (disabled || start < 0 || destination === null ||
          Math.hypot(event.clientX - drag.start.x, event.clientY - drag.start.y) <= 4) return;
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
