import { describe, expect, it } from "vitest";
import { VideoConfigSchema, type BackgroundSegment, type Slide, type Timeline, type VideoConfig } from "@autoayah/core";
import type { CompositionProps } from "./types";
import { backgroundAt, backgroundOpacity, backgroundSpans, frameKeys, settledFrame } from "./remotion/frames";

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

  it("leaves a short remainder as its own span when merging would run a 10 s clip past its end", () => {
    const timeline = timelineOf([slide(1, 0, 312)], 312);
    const spans = backgroundSpans(propsOf(timeline, configOf([video(10), color("#fff")], { by: "seconds", seconds: 30 })));
    expect(spans.map((s) => [s.backgroundIndex, s.from, s.duration])).toEqual([
      [0, 0, 282],
      [1, 282, 30],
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
