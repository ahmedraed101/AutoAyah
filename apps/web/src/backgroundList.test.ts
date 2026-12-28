import { describe, expect, it } from "vitest";
import { VideoConfigSchema, type BackgroundSegment, type VideoConfig } from "@autoayah/core";
import type { MediaResult } from "./api";
import {
  addBackgrounds,
  appendBackground,
  clampTrim,
  clockText,
  duplicateBackground,
  firstSeconds,
  insertBackground,
  isCutShort,
  mediaRefFrom,
  setTrim,
  trimOrWhole,
  isMediaBackground,
  moveBackground,
  pickBackground,
  positionsOf,
  playTimes,
  removeBackground,
  rowKeys,
  sameMedia,
  segmentFrom,
  setPlay,
  setSeveral,
  snapToEnd,
  snapToStart,
  tenthsText,
  trimText,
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

describe("setPlay", () => {
  const a = seg(media("1"));
  const b = seg(media("2"));
  const c = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [a, b] });

  it("sets the play of one background only", () => {
    const play = { kind: "seconds", seconds: 5 } as const;
    expect(setPlay(c, 1, play).backgrounds).toEqual([a, { ...b, play }]);
  });

  it("removes the key when play is undefined", () => {
    const withPlay = setPlay(c, 0, { kind: "end" }).backgrounds!;
    const back = setPlay(config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: withPlay }), 0, undefined).backgrounds!;
    expect(back[0]).not.toHaveProperty("play");
    expect(back).toEqual([a, b]);
  });

  it("setSeveral off drops play from the background it keeps", () => {
    const list = [{ ...a, play: { kind: "end" as const } }, b];
    expect(setSeveral(config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: list }), false).backgrounds![0]).not.toHaveProperty("play");
  });

  it("duplicating keeps play", () => {
    const list = [{ ...a, play: { kind: "seconds" as const, seconds: 7 } }];
    const dup = duplicateBackground(config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: list }), 0).backgrounds!;
    expect(dup[1]).toEqual(list[0]);
  });
});

describe("playTimes", () => {
  const fps = 25;
  const spans = [
    { backgroundIndex: 0, from: 0, duration: 150 },
    { backgroundIndex: 1, from: 150, duration: 100 },
    { backgroundIndex: 0, from: 250, duration: 50 },
  ];

  it("lists the seconds one background is on screen", () => {
    expect(playTimes(spans, 0, fps)).toEqual([
      { start: 0, end: 6 },
      { start: 10, end: 12 },
    ]);
    expect(playTimes(spans, 1, fps)).toEqual([{ start: 6, end: 10 }]);
  });

  it("merges neighbouring stretches of one background", () => {
    const run = [
      { backgroundIndex: 0, from: 0, duration: 50 },
      { backgroundIndex: 0, from: 50, duration: 50 },
    ];
    expect(playTimes(run, 0, fps)).toEqual([{ start: 0, end: 4 }]);
  });

  it("is empty for a background that never shows", () => {
    expect(playTimes(spans, 2, fps)).toEqual([]);
  });
});

describe("isCutShort", () => {
  const clip = (kind: "end" | undefined): BackgroundSegment => ({
    type: "video",
    fromAyah: 1,
    toAyah: 1,
    media: { provider: "upload", id: "a", url: "/a.mp4", duration: 12 },
    ...(kind ? { play: { kind } } : {}),
  });
  it("tells a whole clip that lost its end from one that only gave up its fade", () => {
    expect(isCutShort(clip("end"), [{ start: 0, end: 9.6 }])).toBe(true);
    expect(isCutShort(clip("end"), [{ start: 0, end: 11.4 }])).toBe(false);
    expect(isCutShort(clip(undefined), [{ start: 0, end: 4 }])).toBe(false);
    expect(isCutShort(clip("end"), [])).toBe(false);
  });
});

describe("mediaRefFrom and setTrim", () => {
  it("keeps the trim only when one is set", () => {
    expect(mediaRefFrom(media("1"))).not.toHaveProperty("trim");
    expect(mediaRefFrom({ ...media("1", "video"), trim: { start: 2, end: 12 } }).trim).toEqual({ start: 2, end: 12 });
  });

  it("sets and removes the trim of one background", () => {
    const a = seg(media("1", "video"));
    const b = seg(media("2", "video"));
    const c = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [a, b] });
    const set = setTrim(c, 1, { start: 0, end: 10 }).backgrounds!;
    expect(set[0]).toEqual(a);
    expect(set[1]!.media).toEqual({ ...b.media, trim: { start: 0, end: 10 } });
    const back = setTrim(config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: set }), 1, undefined).backgrounds!;
    expect(back[1]!.media).not.toHaveProperty("trim");
    expect(back).toEqual([a, b]);
  });

  it("leaves a colour background alone", () => {
    const c = config({ backgrounds: [color("#000")] });
    expect(setTrim(c, 0, { start: 0, end: 5 }).backgrounds).toEqual([color("#000")]);
  });
});

describe("trim helpers", () => {
  it("rounds to tenths and keeps the part inside the clip", () => {
    expect(clampTrim({ start: 1.26, end: 9.04 }, 30)).toEqual({ start: 1.3, end: 9 });
    expect(clampTrim({ start: 25, end: 40 }, 30)).toEqual({ start: 25, end: 30 });
    expect(clampTrim({ start: -2, end: 0.2 }, 30)).toEqual({ start: 0, end: 1 });
  });

  it("keeps at least a second", () => {
    expect(clampTrim({ start: 5, end: 5.2 }, 30)).toEqual({ start: 4.2, end: 5.2 });
  });

  it("turns a part that covers the clip into undefined", () => {
    expect(trimOrWhole({ start: 0.02, end: 9.98 }, 10)).toBeUndefined();
    expect(trimOrWhole({ start: 0, end: 8 }, 10)).toEqual({ start: 0, end: 8 });
    expect(trimOrWhole(undefined, 10)).toBeUndefined();
  });

  it("first seconds is whole when the clip is not longer", () => {
    expect(firstSeconds(10, 30)).toEqual({ start: 0, end: 10 });
    expect(firstSeconds(10, 10)).toBeUndefined();
    expect(firstSeconds(15, 12)).toBeUndefined();
  });

  it("formats clock times with Arabic digits for ar", () => {
    expect(clockText(5, "en")).toBe("0:05");
    expect(clockText(65.4, "en")).toBe("1:05");
    expect(clockText(5, "ar")).not.toMatch(/[0-9]/);
  });
});

describe("part handle snapping", () => {
  const durations = [12, 12.04, 12.08, 7.3];

  it("lands the end handle on the clip's end from the last grid step", () => {
    for (const d of durations) {
      const last = Math.floor(d * 10 + 1e-6) / 10;
      expect(snapToEnd(last, d)).toBe(d);
      expect(snapToEnd(last - 0.1, d)).toBeCloseTo(last - 0.1, 9);
    }
  });

  it("lands the start handle on zero from the first grid step", () => {
    expect(snapToStart(0)).toBe(0);
    expect(snapToStart(0.1)).toBe(0.1);
    expect(snapToStart(0.04)).toBe(0);
  });

  it("keeps a part one step short of the whole clip, and not the whole clip", () => {
    for (const d of durations) {
      expect(trimOrWhole({ start: 0, end: d - 0.1 }, d)).toEqual({ start: 0, end: Math.round((d - 0.1) * 10) / 10 });
      expect(trimOrWhole({ start: 0.1, end: d }, d)?.start).toBe(0.1);
    }
  });

  it("still turns the whole clip into undefined", () => {
    for (const d of durations) expect(trimOrWhole({ start: 0, end: d }, d)).toBeUndefined();
  });
});

describe("tenthsText", () => {
  it("shows tenths only where a time is not a whole second", () => {
    expect(tenthsText(6.5, "en")).toBe("0:06.5");
    expect(tenthsText(9, "en")).toBe("0:09");
    expect(tenthsText(6.5, "ar")).toBe("٠:٠٦٫٥");
  });
});

describe("isCutShort with a part", () => {
  it("measures the part that is used, not the whole clip", () => {
    const part: BackgroundSegment = {
      type: "video",
      fromAyah: 1,
      toAyah: 1,
      media: { provider: "upload", id: "a", url: "/a.mp4", duration: 60, trim: { start: 0, end: 10 } },
      play: { kind: "end" },
    };
    expect(isCutShort(part, [{ start: 0, end: 8.6 }])).toBe(true);
    expect(isCutShort(part, [{ start: 0, end: 9.5 }])).toBe(false);
  });
});

describe("trimText", () => {
  it("shows tenths only where an end is not a whole second", () => {
    expect(trimText({ start: 6.5, end: 9 }, "en")).toBe("0:06.5–0:09");
    expect(trimText({ start: 0, end: 59.96 }, "en")).toBe("0:00–1:00");
    expect(trimText({ start: 6.5, end: 70 }, "ar")).toBe("٠:٠٦٫٥–١:١٠");
  });
});

describe("setTrim with a learned length", () => {
  it("fills in a missing length and never replaces a known one", () => {
    const clip = (duration?: number): BackgroundSegment => ({
      type: "video",
      fromAyah: 1,
      toAyah: 3,
      media: { provider: "upload", id: "a", url: "/a.mp4", ...(duration ? { duration } : {}) },
    });
    expect(setTrim(config({ backgrounds: [clip()] }), 0, undefined, 9).backgrounds?.[0]?.media?.duration).toBe(9);
    expect(setTrim(config({ backgrounds: [clip(12)] }), 0, undefined, 9).backgrounds?.[0]?.media?.duration).toBe(12);
  });
});

describe("insertBackground", () => {
  const a = color("#000");
  const b = color("#fff");

  it("puts a background back at its index", () => {
    const list = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [b] });
    expect(insertBackground(list, 0, a).backgrounds).toEqual([a, b]);
  });

  it("clamps an index past the end to the end", () => {
    const list = config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [a] });
    expect(insertBackground(list, 9, b).backgrounds).toEqual([a, b]);
    expect(insertBackground(list, -3, b).backgrounds).toEqual([b, a]);
  });

  it("takes the place of the one picked since, without a timing, when several mode is off", () => {
    const timed: BackgroundSegment = { ...b, play: { kind: "end" } };
    expect(insertBackground(config({ backgrounds: [a] }), 0, timed)).toEqual({ backgrounds: [b] });
  });

  it("fills an empty list in single mode", () => {
    expect(insertBackground(config({ backgrounds: [] }), 0, a).backgrounds).toEqual([a]);
  });
});
