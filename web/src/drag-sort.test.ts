import { describe, expect, it } from "vitest";
import { insertionTarget } from "./drag-sort";

const box = (left: number, top: number, width = 80, height = 30) =>
  ({ left, top, width, height, bottom: top + height }) as DOMRect;

describe("drag insertion slots", () => {
  it("updates the target at a stationary pointer when the list scrolls", () => {
    const pointer = { x: 20, y: 45 };
    const rows = [box(0, 0), box(0, 33), box(0, 66)];
    const scrolled = rows.map(row => box(row.left, row.top - 33));
    expect(insertionTarget(rows, pointer, "vertical")?.slot).toBe(1);
    expect(insertionTarget(scrolled, pointer, "vertical")?.slot).toBe(2);
  });
  it("resolves the first slot, the gap between rows, and the last slot", () => {
    const rows = [box(0, 8), box(0, 41), box(0, 74)];
    expect([9, 39, 107].map(y => insertionTarget(rows, { x: 20, y }, "vertical")?.slot))
      .toEqual([0, 1, 3]);
  });

  it("resolves gaps and row ends when favorite buttons wrap", () => {
    const rows = [box(0, 0), box(90, 0), box(0, 40), box(90, 40)];
    expect(insertionTarget(rows, { x: 85, y: 15 }, "horizontal")?.slot).toBe(1);
    expect(insertionTarget(rows, { x: 168, y: 15 }, "horizontal")).toEqual({ slot: 2, index: 1, side: "after" });
    expect(insertionTarget(rows, { x: 2, y: 55 }, "horizontal")).toEqual({ slot: 2, index: 2, side: "before" });
    expect(insertionTarget(rows, { x: 168, y: 55 }, "horizontal")?.slot).toBe(4);
  });
});
