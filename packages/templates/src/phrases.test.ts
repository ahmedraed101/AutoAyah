import { describe, expect, it } from "vitest";
import { VideoConfigSchema, type BackgroundSegment, type Slide, type StyleConfig, type Timeline } from "@autoayah/core";
import { backgroundTone } from "./Background";
import type { CompositionProps } from "./types";
import { frameKeys, layoutSpans, slideStateAt } from "./remotion/frames";
import { showsPhraseBasmala } from "./slides";

const phrases = [
  { text: "a", from: 0, to: 2, startFrame: 0, endFrame: 30, end: false },
  { text: "b", from: 2, to: 4, startFrame: 30, endFrame: 60, end: true },
];
const slide = (n: number, startFrame: number): Slide => ({
  ayah: { number: n, text: "a b c d", audioUrl: "", audioSeconds: 2, words: ["a", "b", "c", "d"] },
  startFrame,
  durationInFrames: 60,
  durationInSeconds: 2,
  tafsirPages: [],
  phrases,
  backgroundIndex: 0,
});

const timeline = { slides: [slide(1, 0), slide(2, 60)], fps: 30, width: 1080, height: 1920, totalFrames: 120 } as Timeline;

const configOf = (style: Partial<StyleConfig> = {}) =>
  VideoConfigSchema.parse({ surah: 112, from: 1, to: 2, reciter: "r", mode: "phrases", style });

const props = (style?: Partial<StyleConfig>): CompositionProps => ({ timeline, config: configOf(style), surahName: "x" });

describe("phrase mode", () => {
  const layouts = layoutSpans(props());

  it("picks the phrase on screen", () => {
    const [first, second] = layouts;
    expect(slideStateAt(first!, 10, 30).phraseIndex).toBe(0);
    expect(slideStateAt(first!, 40, 30).phraseIndex).toBe(1);
    expect(slideStateAt(second!, 70, 30).phraseIndex).toBe(0);
    expect(slideStateAt(second!, 100, 30).phraseIndex).toBe(1);
  });

  it("fades each phrase in and out, and not at the video's first or last frame", () => {
    const [first, second] = layouts;
    expect(slideStateAt(first!, 0, 30).enter).toBe(1);
    expect(slideStateAt(first!, 30, 30).enter).toBeLessThan(1);
    expect(slideStateAt(first!, 45, 30).enter).toBe(1);
    expect(slideStateAt(first!, 59, 30).enter).toBeLessThan(1);
    expect(slideStateAt(second!, 119, 30).enter).toBe(1);
  });

  it("keys frames by phrase and collapses steady stretches", () => {
    const keys = frameKeys(props())!;
    expect(keys[10]).not.toBe(keys[40]);
    expect(keys[11]).toBe(keys[12]);
    expect(keys[11]).toBe(keys[20]);
  });

  it("leaves the frame keys of non-phrase modes unchanged", () => {
    const plain = { ...props(), config: VideoConfigSchema.parse({ surah: 112, from: 1, to: 2, reciter: "r" }) };
    const keys = frameKeys(plain)!;
    expect(keys[10]).toBe(keys[40]);
  });
});

const segment = (over: Partial<BackgroundSegment>): BackgroundSegment => ({ type: "color", fromAyah: 1, toAyah: 2, ...over });
const light = configOf().style;
const dark = configOf({ theme: "dark" }).style;

describe("backgroundTone", () => {
  it("uses the theme when there is no background", () => {
    expect(backgroundTone(undefined, light)).toBe("light");
    expect(backgroundTone(undefined, dark)).toBe("dark");
  });

  it("treats photos and videos as dark", () => {
    expect(backgroundTone(segment({ type: "image" }), light)).toBe("dark");
    expect(backgroundTone(segment({ type: "video" }), light)).toBe("dark");
  });

  it("reads colours by their luminance", () => {
    expect(backgroundTone(segment({ color: "#000000" }), light)).toBe("dark");
    expect(backgroundTone(segment({ color: "#0b0f0c" }), light)).toBe("dark");
    expect(backgroundTone(segment({ color: "#ffffff" }), dark)).toBe("light");
    expect(backgroundTone(segment({ color: "#f5f0e6" }), dark)).toBe("light");
    expect(backgroundTone(segment({ color: "#fff" }), dark)).toBe("light");
  });

  it("averages gradient stops", () => {
    expect(backgroundTone(segment({ type: "gradient", gradient: ["#000000", "#111111"] }), light)).toBe("dark");
    expect(backgroundTone(segment({ type: "gradient", gradient: ["#ffffff", "#eeeeee"] }), light)).toBe("light");
    expect(backgroundTone(segment({ type: "gradient", gradient: ["#000000", "#ffffff"] }), light)).toBe("light");
  });

  it("falls back to the theme for a colour segment without a colour", () => {
    expect(backgroundTone(segment({ color: undefined }), light)).toBe("light");
    expect(backgroundTone(segment({ color: undefined }), dark)).toBe("dark");
  });
});

describe("phrase Basmalah", () => {
  it("shows above the first phrase of an ayah", () => {
    expect(showsPhraseBasmala("basmala", 0, undefined)).toBe(true);
  });

  it("does not show above later phrases", () => {
    expect(showsPhraseBasmala("basmala", 1, undefined)).toBe(false);
  });

  it("does not show on the Basmalah intro slide, which has its own text", () => {
    expect(showsPhraseBasmala("basmala", 0, true)).toBe(false);
  });

  it("does not show when there is no Basmalah", () => {
    expect(showsPhraseBasmala(undefined, 0, undefined)).toBe(false);
  });
});
