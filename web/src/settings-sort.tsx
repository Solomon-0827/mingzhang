import { closestCenter, DndContext, DragOverlay, KeyboardSensor, PointerSensor, useSensor, useSensors, type CollisionDetection, type UniqueIdentifier } from "@dnd-kit/core";
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Star } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function SettingsSort({ items, disabled, onMove, label, layout, preview, children }: {
  items: string[];
  disabled: boolean;
  onMove: (from: number, to: number) => void;
  label: (id: string) => string;
  layout: "list" | "grid";
  preview: (id: string) => ReactNode;
  children: (ref: (node: HTMLElement | null) => void) => ReactNode;
}) {
  const id = useId();
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  const container = useRef<HTMLElement>(null);
  const reducedMotion = useReducedMotion();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const detectCollision: CollisionDetection = args => {
    const point = args.pointerCoordinates;
    const bounds = container.current?.getBoundingClientRect();
    if (point && bounds && (point.x < bounds.left || point.x > bounds.right ||
      point.y < bounds.top || point.y > bounds.bottom)) return [];
    return closestCenter(args);
  };
  const itemName = (item: UniqueIdentifier) => label(String(item));
  return <DndContext
    id={id}
    sensors={sensors}
    collisionDetection={detectCollision}
    accessibility={{
      screenReaderInstructions: { draggable: "按空格键拿起，方向键移动，空格键放下，Escape 取消。" },
      announcements: {
        onDragStart: ({ active }) => `已拿起${itemName(active.id)}`,
        onDragOver: ({ over }) => over ? `目标位置第 ${items.indexOf(String(over.id)) + 1} 项` : "已移出排序范围",
        onDragEnd: ({ active, over }) => over ? `${itemName(active.id)}已放下` : "已取消排序",
        onDragCancel: () => "已取消排序",
      },
    }}
    onDragStart={({ active }) => setActiveId(active.id)}
    onDragCancel={() => setActiveId(null)}
    onDragEnd={({ active, over }) => {
      setActiveId(null);
      if (disabled || !over || active.id === over.id) return;
      const from = items.indexOf(String(active.id));
      const to = items.indexOf(String(over.id));
      if (from >= 0 && to >= 0) onMove(from, to);
    }}
  >
    <SortableContext items={items} strategy={layout === "grid" ? rectSortingStrategy : verticalListSortingStrategy}>
      {children(node => { container.current = node; })}
    </SortableContext>
    {typeof document !== "undefined" && createPortal(
      <DragOverlay adjustScale={false} dropAnimation={reducedMotion ? null : undefined} className="settings-drag-overlay">
        {typeof activeId === "string" && items.includes(activeId) ? preview(activeId) : null}
      </DragOverlay>, document.body)}
  </DndContext>;
}

function useSettingsSortable(id: string, disabled: boolean) {
  const reducedMotion = useReducedMotion();
  const sortable = useSortable({ id, disabled, transition: reducedMotion ? null : undefined });
  return {
    ...sortable,
    style: { transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition },
    placeholder: sortable.isDragging ? "" : undefined,
  };
}

export function SortableRow({ id, label, disabled, children }: {
  id: string; label: string; disabled: boolean; children: ReactNode;
}) {
  const sort = useSettingsSortable(id, disabled);
  return <li className="sort-row" ref={sort.setNodeRef} style={sort.style} data-sort-placeholder={sort.placeholder}>
    <button type="button" className="drag-handle" ref={sort.setActivatorNodeRef} {...sort.attributes} {...sort.listeners}
      disabled={disabled} aria-label={`拖动排序：${label}`} title="拖动排序，或按空格键与方向键"><GripVertical size={18} /></button>
    {children}
  </li>;
}

export function FavoriteContent({ index, label }: { index: number; label: string }) {
  return <><span className="favorite-position">{index + 1}</span><Star size={14}/><span className="favorite-sort-label">{label}</span></>;
}

export function SortableFavorite({ id, index, label, disabled }: {
  id: string; index: number; label: string; disabled: boolean;
}) {
  const sort = useSettingsSortable(id, disabled);
  return <button type="button" ref={sort.setNodeRef} style={sort.style} data-sort-placeholder={sort.placeholder}
    className="favorite-sort-button" {...sort.attributes} {...sort.listeners} disabled={disabled}
    aria-label={`调整收藏位置：${id}`} title={`${id} · 拖动排序`}>
    <FavoriteContent index={index} label={label} />
  </button>;
}
