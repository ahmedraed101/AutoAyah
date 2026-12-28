import { describe, expect, it } from "vitest";
import { dropIndex, type RowBox } from "./dragSort";

/** Four rows of 50px with no gap, at 0, 50, 100 and 150. */
const even: RowBox[] = [0, 1, 2, 3].map((i) => ({ top: i * 50, height: 50 }));

describe("dropIndex", () => {
  it("stays where it is for a small move", () => {
    expect(dropIndex(even, 1, 0)).toBe(1);
    expect(dropIndex(even, 1, 10)).toBe(1);
    expect(dropIndex(even, 1, -10)).toBe(1);
  });

  it("moves one row down once the dragged bottom passes the next midpoint", () => {
    expect(dropIndex(even, 0, 50)).toBe(1);
    expect(dropIndex(even, 0, 20)).toBe(0);
  });

  it("moves to the end of the list", () => {
    expect(dropIndex(even, 0, 1000)).toBe(3);
  });

  it("moves one row up once the dragged top passes the previous midpoint", () => {
    expect(dropIndex(even, 2, -50)).toBe(1);
    expect(dropIndex(even, 2, -20)).toBe(2);
  });

  it("moves to the start of the list", () => {
    expect(dropIndex(even, 3, -1000)).toBe(0);
  });

  it("uses each row's own height for its midpoint", () => {
    const rows: RowBox[] = [
      { top: 0, height: 20 },
      { top: 20, height: 80 },
      { top: 100, height: 40 },
    ];
    // Dragged bottom at 75: row 1 (midpoint 60) is passed, row 2 (midpoint 120) is not.
    expect(dropIndex(rows, 0, 55)).toBe(1);
    // Dragged top at 30: row 1 (midpoint 60) is still below it, so row 1 is the lowest row passed.
    expect(dropIndex(rows, 2, -70)).toBe(1);
  });

  it("returns the position unchanged for a missing row", () => {
    expect(dropIndex(even, 9, 10)).toBe(9);
  });
});
