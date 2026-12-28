import { describe, expect, it } from "vitest";
import { MediaTrimSchema, usedSeconds } from "./schemas.js";

describe("usedSeconds", () => {
  it("is undefined when the length is unknown", () => {
    expect(usedSeconds(undefined)).toBeUndefined();
    expect(usedSeconds({})).toBeUndefined();
  });

  it("is the whole duration without a trim", () => {
    expect(usedSeconds({ duration: 12 })).toBe(12);
  });

  it("is the trimmed part", () => {
    expect(usedSeconds({ duration: 30, trim: { start: 5, end: 15 } })).toBe(10);
  });

  it("stops at the end of the clip when the trim runs past it", () => {
    expect(usedSeconds({ duration: 12, trim: { start: 5, end: 40 } })).toBe(7);
  });

  it("falls back to the whole duration when the trimmed part is under a second", () => {
    expect(usedSeconds({ duration: 12, trim: { start: 5, end: 5.5 } })).toBe(12);
  });

  it("uses the trimmed part when the duration is unknown", () => {
    expect(usedSeconds({ trim: { start: 2, end: 6 } })).toBe(4);
  });

  it("uses about one second for a one-second part with a fractional start", () => {
    expect(usedSeconds({ duration: 10, trim: { start: 0.4, end: 1.4 } })).toBeCloseTo(1, 6);
  });
});

describe("MediaTrimSchema", () => {
  it("accepts a part of at least one second", () => {
    expect(MediaTrimSchema.safeParse({ start: 0, end: 1 }).success).toBe(true);
  });

  it("refuses a part under one second", () => {
    expect(MediaTrimSchema.safeParse({ start: 3, end: 3.9 }).success).toBe(false);
  });

  it("accepts a one-second part that starts at a fraction", () => {
    expect(MediaTrimSchema.safeParse({ start: 0.4, end: 1.4 }).success).toBe(true);
    expect(MediaTrimSchema.safeParse({ start: 0.9, end: 1.9 }).success).toBe(true);
  });

  it("refuses a part that starts at zero and is under one second", () => {
    expect(MediaTrimSchema.safeParse({ start: 0, end: 0.9 }).success).toBe(false);
  });
});
