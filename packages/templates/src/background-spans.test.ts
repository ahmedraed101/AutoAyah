import { describe, expect, it } from "vitest";
import { VideoConfigSchema, type BackgroundSegment, type Slide, type Timeline, type VideoConfig } from "@autoayah/core";
import type { CompositionProps } from "./types";
import { BACKGROUND_FADE_FRAMES, backgroundAt, backgroundOpacity, backgroundSpans, frameKeys, loopCopies, loopCopyLevel, settledFrame, usedStart, type BackgroundSpan } from "./remotion/frames";

const FPS = 30;
const color = (c: string): BackgroundSegment => ({ type: "color", fromAyah: 1, toAyah: 1, color: c });
const video = (duration: number): BackgroundSegment => ({
  type: "video",
  fromAyah: 1,
  toAyah: 1,
  media: { provider: "upload", id: "v", url: "/uploads/v.mp4", duration },
});

const slide = (n: number, startFrame: number, durationInFrames: number, backgroundIndex = 0, basmalaIntro = false): Slide => ({
  ayah: { number: n, text: "a", audioUrl: "", audioSeconds: 1, ...(basmalaIntro ? { basmalaIntro: true } : {}) },
  startFrame,
  durationInFrames,
  durationInSeconds: durationInFrames / FPS,
  tafsirPages: [],
  backgroundIndex,
});

const timelineOf = (slides: Slide[], totalFrames: number): Timeline => ({
  slides,
  totalFrames,
  totalSeconds: totalFrames / FPS,
  width: 1080,
  height: 1920,
  fps: FPS,
  warnings: [],
});

const configOf = (backgrounds: BackgroundSegment[], backgroundChange?: { by: "seconds" | "end" | "ayah"; seconds: number }): VideoConfig =>
  VideoConfigSchema.parse({ surah: 112, from: 1, to: 3, reciter: "r", backgrounds, ...(backgroundChange ? { backgroundChange } : {}) });

const propsOf = (timeline: Timeline, config: VideoConfig): CompositionProps => ({ timeline, config, surahName: "x" });

describe("backgroundSpans without a change setting", () => {
  it("groups slides by background with no fades", () => {
    const timeline = timelineOf([slide(1, 0, 60, 0), slide(2, 60, 60, 0), slide(3, 120, 60, 1)], 180);
    expect(backgroundSpans(propsOf(timeline, configOf([color("#000"), color("#fff")])))).toEqual([
      { backgroundIndex: 0, from: 0, duration: 120, fadeIn: 0, tail: 0 },
      { backgroundIndex: 1, from: 120, duration: 60, fadeIn: 0, tail: 0 },
    ]);
  });

  it("treats a single background with the field as no sequence", () => {
    const timeline = timelineOf([slide(1, 0, 60), slide(2, 60, 60)], 120);
    expect(backgroundSpans(propsOf(timeline, configOf([color("#000")], { by: "seconds", seconds: 8 })))).toEqual([
      { backgroundIndex: 0, from: 0, duration: 120, fadeIn: 0, tail: 0 },
    ]);
  });
});

describe("seconds mode", () => {
  const four = [color("#111"), color("#222"), color("#333"), color("#444")];

  it("covers the video exactly and cycles through the backgrounds", () => {
    const spans = backgroundSpans(propsOf(timelineOf([slide(1, 0, 1200)], 1200), configOf(four, { by: "seconds", seconds: 8 })));
    expect(spans.map((s) => s.from)).toEqual([0, 240, 480, 720, 960]);
    expect(spans.map((s) => s.backgroundIndex)).toEqual([0, 1, 2, 3, 0]);
    expect(spans.reduce((total, s) => total + s.duration, 0)).toBe(1200);
  });

  it("crossfades each change and lets the outgoing background run on for the fade", () => {
    const spans = backgroundSpans(propsOf(timelineOf([slide(1, 0, 600)], 600), configOf(four.slice(0, 2), { by: "seconds", seconds: 8 })));
    expect(spans[0]).toMatchObject({ fadeIn: 0, tail: 18 });
    expect(spans[1]).toMatchObject({ fadeIn: 18, tail: 18 });
    expect(spans[2]).toMatchObject({ fadeIn: 18, tail: 0 });
  });

  it("moves on before a short video clip would loop", () => {
    const timeline = timelineOf([slide(1, 0, 600)], 600);
    const spans = backgroundSpans(propsOf(timeline, configOf([video(5), color("#fff")], { by: "seconds", seconds: 8 })));
    expect(spans[0]!.duration).toBe(132);
  });

  it("never cuts a video clip below two seconds", () => {
    const timeline = timelineOf([slide(1, 0, 600)], 600);
    const spans = backgroundSpans(propsOf(timeline, configOf([video(1), color("#fff")], { by: "seconds", seconds: 8 })));
    expect(spans[0]!.duration).toBe(60);
  });

  it("shortens the clip's span so the next background gets its two seconds when a short remainder cannot join", () => {
    const timeline = timelineOf([slide(1, 0, 312)], 312);
    const spans = backgroundSpans(propsOf(timeline, configOf([video(10), color("#fff")], { by: "seconds", seconds: 30 })));
    expect(spans.map((s) => [s.backgroundIndex, s.from, s.duration])).toEqual([
      [0, 0, 252],
      [1, 252, 60],
    ]);
  });

  it("plays every clip to its end before the next one, and photos for the set seconds", () => {
    const timeline = timelineOf([slide(1, 0, 1500)], 1500);
    const spans = backgroundSpans(propsOf(timeline, configOf([video(20), color("#fff"), video(5)], { by: "end", seconds: 4 })));
    expect(spans.map((s) => [s.backgroundIndex, s.from, s.duration])).toEqual([
      [0, 0, 582],
      [1, 582, 120],
      [2, 702, 132],
      [0, 834, 582],
      [1, 1416, 84],
    ]);
    expect(spans[0]!.duration + spans[0]!.tail).toBe(20 * FPS);
    expect(spans[2]!.duration + spans[2]!.tail).toBe(5 * FPS);
  });

  it("gives a short remainder to the last span instead of a stub under two seconds", () => {
    const timeline = timelineOf([slide(1, 0, 510)], 510);
    const spans = backgroundSpans(propsOf(timeline, configOf(four.slice(0, 2), { by: "seconds", seconds: 8 })));
    expect(spans.map((s) => [s.from, s.duration])).toEqual([
      [0, 240],
      [240, 270],
    ]);
  });
});

describe("ayah mode", () => {
  const two = [color("#000"), color("#fff")];

  it("changes background at a slide start once two seconds have passed, skipping shorter ones", () => {
    const timeline = timelineOf([slide(1, 0, 100), slide(2, 100, 100), slide(3, 200, 40), slide(4, 240, 80)], 320);
    const spans = backgroundSpans(propsOf(timeline, configOf(two, { by: "ayah", seconds: 8 })));
    expect(spans.map((s) => [s.from, s.backgroundIndex, s.duration])).toEqual([
      [0, 0, 100],
      [100, 1, 100],
      [200, 0, 120],
    ]);
  });

  it("keeps the Basmalah intro on the first ayah's background", () => {
    const timeline = timelineOf([slide(0, 0, 60, 0, true), slide(1, 60, 100), slide(2, 160, 100)], 260);
    const spans = backgroundSpans(propsOf(timeline, configOf(two, { by: "ayah", seconds: 8 })));
    expect(spans.map((s) => [s.from, s.backgroundIndex])).toEqual([
      [0, 0],
      [160, 1],
    ]);
  });
});

describe("frame keys", () => {
  it("are unchanged without a background change", () => {
    const timeline = timelineOf([slide(1, 0, 120, 0), slide(2, 120, 120, 1)], 240);
    const keys = frameKeys(propsOf(timeline, configOf([color("#000"), color("#fff")])));
    expect(keys).not.toBeNull();
    expect(keys!.some((k) => k.includes("|b"))).toBe(false);
  });

  it("differ across a crossfade when a change is set", () => {
    const timeline = timelineOf([slide(1, 0, 240)], 240);
    const keys = frameKeys(propsOf(timeline, configOf([color("#000"), color("#fff")], { by: "seconds", seconds: 4 })))!;
    expect(keys[119]).toMatch(/\|b0:1\.0000$/);
    expect(keys[120]).toMatch(/\|b1:0\.0000$/);
    expect(new Set(keys.slice(120, 138)).size).toBeGreaterThan(1);
  });

  it("is null when a background is a video", () => {
    const timeline = timelineOf([slide(1, 0, 600)], 600);
    expect(frameKeys(propsOf(timeline, configOf([video(5), color("#fff")], { by: "seconds", seconds: 8 })))).toBeNull();
  });
});

describe("settledFrame", () => {
  const timeline = timelineOf([slide(1, 0, 80), slide(2, 80, 60)], 300);
  const config = configOf([color("#000"), color("#fff")], { by: "seconds", seconds: 3 });

  it("is the rest frame outside a background fade", () => {
    expect(settledFrame(propsOf(timeline, config), slide(1, 0, 80))).toBe(10);
  });

  it("waits for the background fade to end when the rest frame falls inside it", () => {
    const props = propsOf(timeline, config);
    const settled = settledFrame(props, slide(2, 80, 60));
    expect(settled).toBe(108);
    const span = backgroundAt(backgroundSpans(props), settled)!;
    expect(backgroundOpacity(span, settled)).toBe(1);
  });
});

describe("pinned ayat", () => {
  const pin = (from: string, to: string = from) => ({ type: "color" as const, fromAyah: 1, toAyah: 1, color: "#777", play: { kind: "ayah" as const, from: `112:${from}`, to: `112:${to}` } });
  const row = (spans: BackgroundSpan[]) => spans.map((s) => [s.backgroundIndex, s.from, s.duration]);
  const five = timelineOf([slide(1, 0, 120), slide(2, 120, 120), slide(3, 240, 120), slide(4, 360, 120), slide(5, 480, 120)], 600);

  it("holds a pin in the middle and continues the flow after it", () => {
    const bgs = [color("#000"), pin("2"), color("#fff")];
    const spans = backgroundSpans(propsOf(five, configOf(bgs, { by: "seconds", seconds: 3 })));
    expect(row(spans)).toEqual([
      [0, 0, 120],
      [1, 120, 120],
      [2, 240, 90],
      [0, 330, 90],
      [2, 420, 90],
      [0, 510, 90],
    ]);
  });

  it("plays a pin on the first ayah through the Basmalah intro", () => {
    const timeline = timelineOf([slide(0, 0, 60, 0, true), slide(1, 60, 120), slide(2, 180, 120)], 300);
    const spans = backgroundSpans(propsOf(timeline, configOf([color("#000"), pin("1")], { by: "seconds", seconds: 3 })));
    expect(row(spans)).toEqual([
      [1, 0, 180],
      [0, 180, 120],
    ]);
  });

  it("holds a pin on the last ayah to the end", () => {
    const timeline = timelineOf([slide(1, 0, 120), slide(2, 120, 120), slide(3, 240, 120)], 360);
    const spans = backgroundSpans(propsOf(timeline, configOf([color("#000"), pin("3"), color("#fff")], { by: "seconds", seconds: 3 })));
    expect(row(spans)).toEqual([
      [0, 0, 90],
      [2, 90, 90],
      [0, 180, 60],
      [1, 240, 120],
    ]);
  });

  it("plays an ayah range as one pin", () => {
    const timeline = timelineOf([slide(1, 0, 100), slide(2, 100, 100), slide(3, 200, 100), slide(4, 300, 100)], 400);
    const spans = backgroundSpans(propsOf(timeline, configOf([color("#000"), pin("2", "3"), color("#fff")], { by: "seconds", seconds: 3 })));
    expect(row(spans)).toEqual([
      [0, 0, 100],
      [1, 100, 200],
      [2, 300, 100],
    ]);
  });

  it("splits an ayah shared by two pins evenly, in list order", () => {
    const timeline = timelineOf([slide(1, 0, 120), slide(2, 120, 120)], 240);
    const spans = backgroundSpans(propsOf(timeline, configOf([pin("2"), pin("2"), color("#fff")], { by: "seconds", seconds: 3 })));
    expect(row(spans)).toEqual([
      [2, 0, 120],
      [0, 120, 60],
      [1, 180, 60],
    ]);
  });

  it("gives an ayah to the narrower pin inside a wider one", () => {
    const timeline = timelineOf([slide(1, 0, 100), slide(2, 100, 100), slide(3, 200, 100)], 300);
    const wide = { ...pin("1", "3"), color: "#111" };
    const spans = backgroundSpans(propsOf(timeline, configOf([wide, pin("2"), color("#fff")], { by: "seconds", seconds: 3 })));
    expect(row(spans)).toEqual([
      [0, 0, 100],
      [1, 100, 100],
      [0, 200, 100],
    ]);
  });

  it("holds a gap inside the pins and a leading gap when no background is in turn", () => {
    const middle = timelineOf([slide(1, 0, 100), slide(2, 100, 40), slide(3, 140, 100)], 240);
    expect(row(backgroundSpans(propsOf(middle, configOf([pin("1"), pin("3")], { by: "seconds", seconds: 3 }))))).toEqual([
      [0, 0, 140],
      [1, 140, 100],
    ]);
    const leading = timelineOf([slide(1, 60, 100), slide(2, 160, 100)], 260);
    expect(row(backgroundSpans(propsOf(leading, configOf([pin("1"), pin("2")], { by: "seconds", seconds: 3 }))))).toEqual([
      [0, 0, 160],
      [1, 160, 100],
    ]);
  });

  it("plays a pin outside the video in turn, as without play", () => {
    const timeline = timelineOf([slide(1, 0, 120), slide(2, 120, 120)], 240);
    const change = { by: "seconds" as const, seconds: 3 };
    const outside = backgroundSpans(propsOf(timeline, configOf([color("#000"), pin("50", "60"), color("#fff")], change)));
    const plain = backgroundSpans(propsOf(timeline, configOf([color("#000"), color("#777"), color("#fff")], change)));
    expect(outside).toEqual(plain);
    expect(row(outside)).toEqual([
      [0, 0, 90],
      [1, 90, 90],
      [2, 180, 60],
    ]);
  });

  it("matches surah keys across surahs", () => {
    const first = { ...slide(1, 0, 120), ayah: { ...slide(1, 0, 120).ayah, surah: 2 } };
    const timeline = timelineOf([first, slide(1, 120, 120)], 240);
    const spans = backgroundSpans(propsOf(timeline, configOf([color("#000"), { ...pin("1"), play: { kind: "ayah", from: "2:1", to: "2:1" } }, color("#fff")], { by: "seconds", seconds: 3 })));
    expect(row(spans)).toEqual([
      [1, 0, 120],
      [0, 120, 120],
    ]);
  });

  it("absorbs a short gap into the pin before it, and a short leading gap into the pin after it", () => {
    const short = timelineOf([slide(1, 0, 100), slide(2, 100, 40), slide(3, 140, 100)], 240);
    const bgs = [pin("1"), pin("3"), color("#fff"), color("#000")];
    expect(row(backgroundSpans(propsOf(short, configOf(bgs, { by: "seconds", seconds: 3 }))))).toEqual([
      [0, 0, 140],
      [1, 140, 100],
    ]);
    const lead = timelineOf([slide(1, 20, 100), slide(2, 120, 100)], 220);
    expect(row(backgroundSpans(propsOf(lead, configOf([pin("1"), pin("2"), color("#fff"), color("#000")], { by: "seconds", seconds: 3 }))))).toEqual([
      [0, 0, 120],
      [1, 120, 100],
    ]);
  });

  it("runs a lone flow background for the whole gap", () => {
    const timeline = timelineOf([slide(1, 0, 120), slide(2, 120, 120), slide(3, 240, 120)], 360);
    const spans = backgroundSpans(propsOf(timeline, configOf([color("#000"), pin("2")], { by: "seconds", seconds: 3 })));
    expect(row(spans)).toEqual([
      [0, 0, 120],
      [1, 120, 120],
      [0, 240, 120],
    ]);
  });

  it("starts a lone first-seconds clip over instead of letting it run on", () => {
    const timeline = timelineOf([slide(1, 0, 450), slide(2, 450, 120)], 570);
    const clip: BackgroundSegment = { ...video(20), play: { kind: "seconds", seconds: 5 } };
    expect(row(backgroundSpans(propsOf(timeline, configOf([clip, pin("2")], { by: "seconds", seconds: 8 }))))).toEqual([
      [0, 0, 150],
      [0, 150, 150],
      [0, 300, 150],
      [1, 450, 120],
    ]);
  });

  it("gives a remainder under a second to a first-seconds background instead of flashing the next", () => {
    const timeline = timelineOf([slide(1, 0, 170), slide(2, 170, 120)], 290);
    const clip: BackgroundSegment = { ...video(20), play: { kind: "seconds", seconds: 5 } };
    expect(row(backgroundSpans(propsOf(timeline, configOf([clip, color("#000"), pin("2")], { by: "seconds", seconds: 8 }))))).toEqual([
      [0, 0, 170],
      [2, 170, 120],
    ]);
  });

  it("settles a slide whose pin starts there after the background fade", () => {
    const timeline = timelineOf([slide(1, 0, 80), slide(2, 80, 60)], 300);
    const props = propsOf(timeline, configOf([color("#000"), pin("2")], { by: "seconds", seconds: 3 }));
    const settled = settledFrame(props, slide(2, 80, 60));
    expect(settled).toBe(98);
    expect(backgroundOpacity(backgroundAt(backgroundSpans(props), settled)!, settled)).toBe(1);
  });
});

describe("play per background", () => {
  const seconds = (n: number) => ({ kind: "seconds" as const, seconds: n });
  const clip = (duration: number, play?: { kind: "end" } | { kind: "seconds"; seconds: number }): BackgroundSegment => ({
    ...video(duration),
    ...(play ? { play } : {}),
  });
  const row = (spans: BackgroundSpan[]) => spans.map((s) => [s.backgroundIndex, s.from, s.duration]);

  it("gives each kind of play its frames", () => {
    const timeline = timelineOf([slide(1, 0, 1500)], 1500);
    const bgs = [{ ...color("#111"), play: seconds(5) }, clip(20, { kind: "end" }), color("#222")];
    const spans = backgroundSpans(propsOf(timeline, configOf(bgs, { by: "seconds", seconds: 8 })));
    expect(row(spans)).toEqual([
      [0, 0, 150],
      [1, 150, 582],
      [2, 732, 240],
      [0, 972, 150],
      [1, 1122, 378],
    ]);
  });

  it("plays by ayah with seconds play for the first", () => {
    const timeline = timelineOf([slide(1, 0, 150), slide(2, 150, 150), slide(3, 300, 150), slide(4, 450, 150), slide(5, 600, 150)], 900);
    const bgs = [{ ...color("#111"), play: seconds(5) }, color("#222"), color("#333")];
    const spans = backgroundSpans(propsOf(timeline, configOf(bgs, { by: "ayah", seconds: 8 })));
    expect(row(spans)).toEqual([
      [0, 0, 150],
      [1, 150, 150],
      [2, 300, 150],
      [0, 450, 150],
      [1, 600, 300],
    ]);
  });

  it("caps seconds at a clip's length", () => {
    const timeline = timelineOf([slide(1, 0, 600)], 600);
    const spans = backgroundSpans(propsOf(timeline, configOf([clip(5, seconds(8)), color("#fff")], { by: "seconds", seconds: 3 })));
    expect(spans[0]!.duration).toBe(132);
  });

  it("plays one second when asked for one", () => {
    const timeline = timelineOf([slide(1, 0, 300)], 300);
    const bgs = [{ ...color("#000"), play: seconds(1) }, color("#fff")];
    const spans = backgroundSpans(propsOf(timeline, configOf(bgs, { by: "seconds", seconds: 3 })));
    expect(row(spans)).toEqual([
      [0, 0, 30],
      [1, 30, 90],
      [0, 120, 30],
      [1, 150, 90],
      [0, 240, 30],
      [1, 270, 30],
    ]);
  });

  it("keeps every config covering the video in order", () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const randomPlay = (count: number): BackgroundSegment["play"] => {
      const pick = rand(5);
      if (pick === 0) return undefined;
      if (pick === 1) return seconds(1 + rand(10));
      if (pick === 2) return { kind: "end" };
      return { kind: "ayah", from: `112:${1 + rand(count + 1)}`, to: `112:${1 + rand(count + 1)}` };
    };
    for (let run = 0; run < 300; run++) {
      const count = 1 + rand(5);
      const slides: Slide[] = [];
      let at = rand(40);
      for (let k = 1; k <= count; k++) {
        const len = 10 + rand(200);
        slides.push(slide(k, at, len, 0, k === 1 && rand(2) === 0));
        at += len;
      }
      const totalFrames = at + rand(50);
      const bgs: BackgroundSegment[] = Array.from({ length: 2 + rand(3) }, () => {
        const play = randomPlay(count);
        return rand(3) === 0 ? { ...video(3 + rand(10)), ...(play ? { play } : {}) } : { ...color("#000"), ...(play ? { play } : {}) };
      });
      const by = (["seconds", "end", "ayah"] as const)[rand(3)]!;
      const spans = backgroundSpans(propsOf(timelineOf(slides, totalFrames), configOf(bgs, { by, seconds: 3 + rand(20) })));
      const context = `run ${run}`;
      expect(spans[0]!.from, context).toBe(0);
      spans.forEach((s, i) => {
        expect(s.duration, context).toBeGreaterThan(0);
        if (i > 0) expect(s.from, context).toBe(spans[i - 1]!.from + spans[i - 1]!.duration);
      });
      expect(spans[spans.length - 1]!.from + spans[spans.length - 1]!.duration, context).toBe(totalFrames);
      expect(new Set(spans.map((s) => s.from)).size, context).toBe(spans.length);
    }
  });
});

describe("loopCopies", () => {
  it("is one copy when the span is no longer than the clip", () => {
    expect(loopCopies(100, 200, 30)).toEqual([{ from: 0, duration: 100, fadeIn: 0 }]);
    expect(loopCopies(300, 300, 30)).toEqual([{ from: 0, duration: 300, fadeIn: 0 }]);
  });

  it("repeats a long span with a one-second blend, the last copy cut at the span's end", () => {
    expect(loopCopies(900, 300, 30)).toEqual([
      { from: 0, duration: 300, fadeIn: 0 },
      { from: 270, duration: 300, fadeIn: 30 },
      { from: 540, duration: 300, fadeIn: 30 },
      { from: 810, duration: 90, fadeIn: 30 },
    ]);
  });

  it("blends a one-second clip over a shorter fade", () => {
    const copies = loopCopies(100, 30, 30);
    expect(copies.map((c) => c.from)).toEqual([0, 20, 40, 60, 80]);
    expect(copies.map((c) => c.fadeIn)).toEqual([0, 10, 10, 10, 10]);
    expect(copies[4]!.duration).toBe(20);
  });

  it("covers every span length with copies in bounds, and keeps the previous copy on screen through each blend", () => {
    for (let total = 1; total <= 400; total += 3) {
      for (let length = 1; length <= 120; length += 2) {
        const copies = loopCopies(total, length, 30);
        const context = `total ${total} length ${length}`;
        expect(copies[0]!.from, context).toBe(0);
        copies.forEach((c, k) => {
          expect(c.duration, context).toBeGreaterThan(0);
          expect(c.duration, context).toBeLessThanOrEqual(length);
          expect(c.from + c.duration, context).toBeLessThanOrEqual(total);
          if (k === 0) return;
          const prev = copies[k - 1]!;
          expect(c.from, context).toBeGreaterThan(prev.from);
          expect(c.from, context).toBeLessThanOrEqual(prev.from + prev.duration);
          expect(c.from + c.fadeIn, context).toBeLessThanOrEqual(prev.from + prev.duration);
        });
        const last = copies[copies.length - 1]!;
        expect(last.from + last.duration, context).toBe(total);
      }
    }
  });
});

describe("loopCopyLevel", () => {
  it("keeps the first copy full and blends later copies in from nothing to full", () => {
    const copies = loopCopies(900, 300, 30);
    expect(loopCopyLevel(copies, 0, 0)).toBe(1);
    expect(loopCopyLevel(copies, 1, 268)).toBe(0);
    expect(loopCopyLevel(copies, 1, 270)).toBeGreaterThan(0);
    expect(loopCopyLevel(copies, 1, 270)).toBeLessThan(1);
    expect(loopCopyLevel(copies, 1, 299)).toBeLessThan(1);
    expect(loopCopyLevel(copies, 1, 300)).toBe(1);
  });
});

describe("usedStart", () => {
  it("is the trim start, or 0 without a usable trim", () => {
    expect(usedStart(undefined)).toBe(0);
    expect(usedStart({ duration: 12 })).toBe(0);
    expect(usedStart({ duration: 12, trim: { start: 5, end: 40 } })).toBe(5);
    expect(usedStart({ duration: 12, trim: { start: 5, end: 5.5 } })).toBe(0);
    expect(usedStart({ duration: 10, trim: { start: 0.4, end: 1.4 } })).toBe(0.4);
  });
});

describe("trimmed video backgrounds", () => {
  const trimmed = (duration: number, trim: { start: number; end: number }, play?: BackgroundSegment["play"]): BackgroundSegment => {
    const base = video(duration);
    return { ...base, media: { ...base.media!, trim }, ...(play ? { play } : {}) };
  };
  const row = (spans: BackgroundSpan[]) => spans.map((s) => [s.backgroundIndex, s.from, s.duration]);

  it("plays only the trimmed part to its end with play end", () => {
    const timeline = timelineOf([slide(1, 0, 1500)], 1500);
    const spans = backgroundSpans(propsOf(timeline, configOf([trimmed(20, { start: 5, end: 15 }, { kind: "end" }), color("#fff")], { by: "seconds", seconds: 4 })));
    expect(spans[0]!.duration).toBe(282);
    expect(spans[0]!.duration + spans[0]!.tail).toBe(10 * FPS);
  });

  it("plays only the trimmed part to its end with by end", () => {
    const timeline = timelineOf([slide(1, 0, 1500)], 1500);
    const spans = backgroundSpans(propsOf(timeline, configOf([trimmed(20, { start: 5, end: 15 }), color("#fff")], { by: "end", seconds: 4 })));
    expect(row(spans)[0]).toEqual([0, 0, 282]);
    expect(spans[0]!.duration + spans[0]!.tail).toBe(10 * FPS);
  });

  it("blends a clip starting over longer than a first start", () => {
    const timeline = timelineOf([slide(1, 0, 450), slide(2, 450, 120)], 570);
    const clip: BackgroundSegment = { ...video(20), play: { kind: "seconds", seconds: 5 } };
    const pinned: BackgroundSegment = { type: "color", fromAyah: 1, toAyah: 1, color: "#777", play: { kind: "ayah", from: "112:2", to: "112:2" } };
    const spans = backgroundSpans(propsOf(timeline, configOf([clip, pinned], { by: "seconds", seconds: 8 })));
    expect(spans.map((s) => [s.backgroundIndex, s.from, s.duration, s.fadeIn])).toEqual([
      [0, 0, 150, 0],
      [0, 150, 150, 30],
      [0, 300, 150, 30],
      [1, 450, 120, BACKGROUND_FADE_FRAMES],
    ]);
  });

  it("keeps the usual fade when the clip cannot run its blend", () => {
    const timeline = timelineOf([slide(1, 0, 450), slide(2, 450, 120)], 570);
    const clip: BackgroundSegment = { ...video(5), play: { kind: "seconds", seconds: 5 } };
    const pinned: BackgroundSegment = { type: "color", fromAyah: 1, toAyah: 1, color: "#777", play: { kind: "ayah", from: "112:2", to: "112:2" } };
    const spans = backgroundSpans(propsOf(timeline, configOf([clip, pinned], { by: "seconds", seconds: 8 })));
    expect(spans[1]).toMatchObject({ backgroundIndex: 0, fadeIn: BACKGROUND_FADE_FRAMES });
  });
});

describe("short remainder after a clip", () => {
  const row = (spans: BackgroundSpan[]) => spans.map((s) => [s.backgroundIndex, s.from, s.duration]);

  it("splits 305 frames of two 10 s clips into 245 and 60 when playing to the end", () => {
    const timeline = timelineOf([slide(1, 0, 305)], 305);
    const spans = backgroundSpans(propsOf(timeline, configOf([video(10), color("#fff")], { by: "end", seconds: 4 })));
    expect(row(spans)).toEqual([
      [0, 0, 245],
      [1, 245, 60],
    ]);
  });

  it("shortens a first-seconds clip the same way", () => {
    const timeline = timelineOf([slide(1, 0, 302)], 302);
    const bgs = [{ ...video(10), play: { kind: "seconds" as const, seconds: 10 } }, color("#fff")];
    const spans = backgroundSpans(propsOf(timeline, configOf(bgs, { by: "seconds", seconds: 8 })));
    expect(row(spans)).toEqual([
      [0, 0, 272],
      [1, 272, 30],
    ]);
  });

  it("lets the span take the whole rest when shortening would leave it under the joining length", () => {
    const timeline = timelineOf([slide(1, 0, 100)], 100);
    const spans = backgroundSpans(propsOf(timeline, configOf([video(3), color("#fff")], { by: "end", seconds: 4 })));
    expect(row(spans)).toEqual([[0, 0, 100]]);
  });

  it("keeps every span contiguous, not overlapping, with a last span of at least two seconds", () => {
    const clips = [video(3), color("#fff"), video(10), video(7.3)];
    const cases: [BackgroundSegment[], "end" | "seconds"][] = [
      [clips, "end"],
      [clips, "seconds"],
    ];
    for (let total = 100; total <= 2000; total += 7) {
      for (const [bgs, by] of cases) {
        const timeline = timelineOf([slide(1, 0, total)], total);
        const spans = backgroundSpans(propsOf(timeline, configOf(bgs, { by, seconds: 4 })));
        let cursor = 0;
        for (const s of spans) {
          expect(s.from).toBe(cursor);
          expect(s.duration).toBeGreaterThan(0);
          cursor += s.duration;
        }
        expect(cursor).toBe(total);
        const last = spans[spans.length - 1]!;
        expect(last.duration).toBeGreaterThanOrEqual(Math.min(2 * FPS, total));
      }
    }
  });
});
