import { describe, expect, it } from "vitest";
import { moveTranslationBreak, toggleBreak } from "./phraseEdit";

describe("toggleBreak", () => {
  it("adds a break in order and removes it when tapped again", () => {
    expect(toggleBreak([3], 1, 6)).toEqual([1, 3]);
    expect(toggleBreak([1, 3], 3, 6)).toEqual([1]);
  });

  it("leaves word 0 and out-of-range words alone", () => {
    expect(toggleBreak([2], 0, 6)).toEqual([2]);
    expect(toggleBreak([2], 6, 6)).toEqual([2]);
  });
});

describe("moveTranslationBreak", () => {
  it("moves the nearest break to the tapped word", () => {
    expect(moveTranslationBreak([3, 7], 5, 10)).toEqual({ breaks: [5, 7], index: 0 });
    expect(moveTranslationBreak([3, 7], 8, 10)).toEqual({ breaks: [3, 8], index: 1 });
  });

  it("keeps the order and refuses word 0 or the end", () => {
    expect(moveTranslationBreak([3, 4], 4, 10)).toEqual({ breaks: [3, 4], index: 1 });
    expect(moveTranslationBreak([3], 0, 10)).toBeNull();
    expect(moveTranslationBreak([3], 10, 10)).toBeNull();
  });

  it("returns null with no breaks", () => {
    expect(moveTranslationBreak([], 4, 10)).toBeNull();
  });
});
