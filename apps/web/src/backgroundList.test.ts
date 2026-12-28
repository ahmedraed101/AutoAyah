import { describe, expect, it } from "vitest";
import { VideoConfigSchema, type BackgroundSegment, type VideoConfig } from "@autoayah/core";
import type { MediaResult } from "./api";
import {
  addBackgrounds,
  appendBackground,
  duplicateBackground,
  isMediaBackground,
  moveBackground,
  pickBackground,
  positionsOf,
  removeBackground,
  rowKeys,
  sameMedia,
  segmentFrom,
  setSeveral,
} from "./backgroundList";

const config = (overrides: Record<string, unknown> = {}): VideoConfig =>
  VideoConfigSchema.parse({ surah: 2, from: 1, to: 3, reciter: "qdc-7", mode: "ayah", aspectRatio: "9:16", ...overrides });

const media = (id: string, type: "image" | "video" = "image"): MediaResult => ({
  provider: "pexels",
  id,
  url: `/m/${id}`,
  type,
});

const color = (c: string): BackgroundSegment => ({ type: "color", fromAyah: 1, toAyah: 3, color: c });
const seg = (m: MediaResult): BackgroundSegment => segmentFrom(config(), m);

describe("sameMedia", () => {
  it("compares type, provider and id, and is safe with missing values", () => {
    expect(sameMedia({ type: "image", provider: "pexels", id: "1" }, { type: "image", provider: "pexels", id: "1" })).toBe(true);
    expect(sameMedia({ type: "image", provider: "pexels", id: "1" }, { type: "image", provider: "unsplash", id: "1" })).toBe(false);
    expect(sameMedia(undefined, { type: "image", provider: "pexels", id: "1" })).toBe(false);
    expect(sameMedia(undefined, undefined)).toBe(false);
  });

  it("keeps a photo and a video that share a provider id apart", () => {
    const photo = media("123");
    const clip = media("123", "video");
    expect(sameMedia(photo, clip)).toBe(false);
    const c = config({ backgroundChange: { by: "seconds", seconds: 8 } });
    expect(addBackgrounds(c, [photo, clip]).backgrounds).toEqual([seg(photo), seg(clip)]);
    const both = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [seg(photo), seg(clip)] });
    expect(pickBackground(both, clip).backgrounds).toEqual([seg(photo)]);
  });
});

describe("pickBackground", () => {
  it("without backgroundChange, the one picked background replaces the list", () => {
    const c = config({ backgrounds: [color("#000"), seg(media("1"))] });
    expect(pickBackground(c, media("2"))).toEqual({ backgrounds: [seg(media("2"))] });
  });

  it("with backgroundChange, appends a new item and drops colors", () => {
    const c = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [color("#000")] });
    expect(pickBackground(c, media("1")).backgrounds).toEqual([seg(media("1"))]);
    const d = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [seg(media("1"))] });
    expect(pickBackground(d, media("2")).backgrounds).toEqual([seg(media("1")), seg(media("2"))]);
  });

  it("with backgroundChange, removes an item already in the list", () => {
    const c = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [seg(media("1")), seg(media("2"))] });
    expect(pickBackground(c, media("1")).backgrounds).toEqual([seg(media("2"))]);
  });
});

describe("addBackgrounds", () => {
  it("without backgroundChange keeps only the last item", () => {
    expect(addBackgrounds(config(), [media("1"), media("2")])).toEqual({ backgrounds: [seg(media("2"))] });
  });

  it("with backgroundChange appends the new items not already in", () => {
    const c = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [seg(media("1"))] });
    expect(addBackgrounds(c, [media("1"), media("2"), media("3", "video")]).backgrounds).toEqual([
      seg(media("1")),
      seg(media("2")),
      seg(media("3", "video")),
    ]);
  });

  it("with no items changes nothing", () => {
    expect(addBackgrounds(config(), [])).toEqual({});
  });
});

describe("moveBackground and removeBackground", () => {
  const list = [seg(media("1")), seg(media("2")), seg(media("3"))];
  const c = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: list });

  it("swaps with the neighbour", () => {
    expect(moveBackground(c, 0, 1).backgrounds).toEqual([list[1], list[0], list[2]]);
    expect(moveBackground(c, 2, -1).backgrounds).toEqual([list[0], list[2], list[1]]);
  });

  it("leaves the order alone past either end", () => {
    expect(moveBackground(c, 0, -1).backgrounds).toEqual(list);
    expect(moveBackground(c, 2, 1).backgrounds).toEqual(list);
  });

  it("moves by more than one place", () => {
    expect(moveBackground(c, 0, 2).backgrounds).toEqual([list[1], list[2], list[0]]);
    expect(moveBackground(c, 2, -2).backgrounds).toEqual([list[2], list[0], list[1]]);
  });

  it("removes one by index", () => {
    expect(removeBackground(c, 1).backgrounds).toEqual([list[0], list[2]]);
  });
});

describe("setSeveral", () => {
  it("turning on keeps only the photos and videos, with 8 seconds", () => {
    const c = config({ backgrounds: [color("#000"), seg(media("1"))] });
    expect(setSeveral(c, true)).toEqual({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [seg(media("1"))] });
  });

  it("turning off keeps the first background only", () => {
    const c = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [seg(media("1")), seg(media("2"))] });
    expect(setSeveral(c, false)).toEqual({ backgroundChange: undefined, backgrounds: [seg(media("1"))] });
  });
});

describe("isMediaBackground", () => {
  it("is true for images and videos only", () => {
    expect(isMediaBackground(seg(media("1")))).toBe(true);
    expect(isMediaBackground(seg(media("2", "video")))).toBe(true);
    expect(isMediaBackground(color("#000"))).toBe(false);
  });
});

describe("duplicates", () => {
  const a = seg(media("1"));
  const b = seg(media("2"));

  it("inserts a copy right after the item", () => {
    const c = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [a, b] });
    expect(duplicateBackground(c, 0).backgrounds).toEqual([a, a, b]);
    expect(duplicateBackground(c, 1).backgrounds).toEqual([a, b, b]);
  });

  it("leaves the list as it is for an index out of range", () => {
    const c = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [a, b] });
    expect(duplicateBackground(c, 2).backgrounds).toEqual([a, b]);
    expect(duplicateBackground(c, -1).backgrounds).toEqual([a, b]);
  });

  it("lists the positions of every copy", () => {
    expect(positionsOf([a, b, a], media("1"))).toEqual([0, 2]);
    expect(positionsOf([a, b], media("9"))).toEqual([]);
  });

  it("gives each copy its own key", () => {
    expect(rowKeys([a, b, a])).toEqual(["image-pexels-1-0", "image-pexels-2-0", "image-pexels-1-1"]);
    expect(new Set(rowKeys([a, a, a])).size).toBe(3);
  });

  it("a tap on an item already in the list removes only its last copy", () => {
    const c = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [a, b, a] });
    expect(pickBackground(c, media("1")).backgrounds).toEqual([a, b]);
  });

  it("add again appends another copy at the end", () => {
    const c = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [a, b] });
    expect(appendBackground(c, media("1")).backgrounds).toEqual([a, b, a]);
  });
});
