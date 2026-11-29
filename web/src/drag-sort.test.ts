import { describe, expect, it } from "vitest";
import { insertionSlot } from "./drag-sort";

const box = (left: number, top: number, width = 80, height = 30) =>
  ({ left, top, width, height, bottom: top + height }) as DOMRect;

describe("drag insertion slots", () => {
  it("resolves the first slot, the gap between rows, and the last slot", () => {
    const rows = [box(0, 8), box(0, 41), box(0, 74)];
    expect([9, 39, 107].map(y => insertionSlot(rows, { x: 20, y }, "vertical")))
      .toEqual([0, 1, 3]);
  });

  it("resolves gaps and row ends when favorite buttons wrap", () => {
    const rows = [box(0, 0), box(90, 0), box(0, 40), box(90, 40)];
    expect(insertionSlot(rows, { x: 85, y: 15 }, "horizontal")).toBe(1);
    expect(insertionSlot(rows, { x: 168, y: 15 }, "horizontal")).toBe(2);
    expect(insertionSlot(rows, { x: 2, y: 55 }, "horizontal")).toBe(2);
    expect(insertionSlot(rows, { x: 168, y: 55 }, "horizontal")).toBe(4);
  });
});
