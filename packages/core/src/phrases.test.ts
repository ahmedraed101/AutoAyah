import { describe, expect, it } from "vitest";
import {
  autoPhraseBreaks,
  autoTranslationBreaks,
  phraseBreaks,
  phraseSpans,
  translationBreaks,
  translationWords,
} from "./phrases.js";
import { hashConfig } from "./hash.js";
import { VideoConfigSchema, type ResolvedAyah, type VideoConfig } from "./schemas.js";
import { buildTimeline } from "./timing.js";

const FPS = 30;
const letters = (s: string) => [...s.replace(/[\p{M}\s]/gu, "")].length;

const ARABIC = ["يَٰعِبَادِ", "لَا", "خَوْفٌ", "عَلَيْكُمُ", "ٱلْيَوْمَ", "وَلَآ", "أَنتُمْ", "تَحْزَنُونَ"];
const TRANSLATION = `[To whom Allah will say], "O My servants, no fear will there be concerning you this Day, nor will you grieve,`;

const config = (extra: Record<string, unknown> = {}): VideoConfig =>
  VideoConfigSchema.parse({
    surah: 1,
    from: 1,
    to: 1,
    reciter: "Alafasy_128kbps",
    mode: "phrases",
    translation: "en.sahih",
    style: { phraseWords: 3 },
    ...extra,
  });

const ayah = (over: Partial<ResolvedAyah> = {}): ResolvedAyah => ({
  number: 1,
  text: "w1 w2 w3 w4 w5 w6",
  audioUrl: "https://example.test/a.mp3",
  audioSeconds: 2,
  translation: "alpha beta gamma delta epsilon zeta",
  ...over,
});

describe("autoPhraseBreaks", () => {
  it("cuts the example ayah before its second phrase", () => {
    expect(autoPhraseBreaks(ARABIC, 6)).toEqual([5]);
  });

  it("cuts after a waqf mark but not after the don't-stop mark", () => {
    expect(autoPhraseBreaks(["a", "b", "c\u06D6", "d", "e", "f"], 10)).toEqual([3]);
    expect(autoPhraseBreaks(["a", "b", "c\u06D9", "d", "e", "f"], 10)).toEqual([]);
  });

  it("never cuts after the last word", () => {
    expect(autoPhraseBreaks(["a", "b", "c", "d\u06D6"], 10)).toEqual([]);
  });

  it("keeps every phrase within maxWords", () => {
    const words = Array.from({ length: 12 }, (_, i) => `w${i}`);
    const breaks = autoPhraseBreaks(words, 5);
    const starts = [0, ...breaks, words.length];
    const sizes = starts.slice(0, -1).map((from, i) => starts[i + 1]! - from);
    expect(sizes.every((s) => s <= 5)).toBe(true);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(12);
  });
});

const KURSI = [
  "ٱللَّهُ", "لَآ", "إِلَٰهَ", "إِلَّا", "هُوَ", "ٱلْحَىُّ", "ٱلْقَيُّومُ ۚ", "لَا", "تَأْخُذُهُۥ", "سِنَةٌۭ", "وَلَا", "نَوْمٌۭ ۚ",
  "لَّهُۥ", "مَا", "فِى", "ٱلسَّمَٰوَٰتِ", "وَمَا", "فِى", "ٱلْأَرْضِ ۗ", "مَن", "ذَا", "ٱلَّذِى", "يَشْفَعُ", "عِندَهُۥٓ", "إِلَّا",
  "بِإِذْنِهِۦ ۚ", "يَعْلَمُ", "مَا", "بَيْنَ", "أَيْدِيهِمْ", "وَمَا", "خَلْفَهُمْ ۖ", "وَلَا", "يُحِيطُونَ", "بِشَىْءٍۢ", "مِّنْ",
  "عِلْمِهِۦٓ", "إِلَّا", "بِمَا", "شَآءَ ۚ", "وَسِعَ", "كُرْسِيُّهُ", "ٱلسَّمَٰوَٰتِ", "وَٱلْأَرْضَ ۖ", "وَلَا", "يَـُٔودُهُۥ",
  "حِفْظُهُمَا ۚ", "وَهُوَ", "ٱلْعَلِىُّ", "ٱلْعَظِيمُ",
];
const KURSI_TRANSLATION = `Allah - there is no deity except Him, the Ever-Living, the Sustainer of [all] existence. Neither drowsiness overtakes Him nor sleep. To Him belongs whatever is in the heavens and whatever is on the earth. Who is it that can intercede with Him except by His permission? He knows what is [presently] before them and what will be after them, and they encompass not a thing of His knowledge except for what He wills. His Kursi extends over the heavens and the earth, and their preservation tires Him not. And He is the Most High, the Most Great.`;

describe("Ayat al-Kursi", () => {
  const ILLA = "إِلَّا";
  const breaks = autoPhraseBreaks(KURSI, 6);
  const starts = [0, ...breaks, KURSI.length];
  const phrases = starts.slice(0, -1).map((from, i) => KURSI.slice(from, starts[i + 1]));
  const weights = phrases.map((p) => letters(p.join(" ")));
  const waqfEnd = phrases.map((p) => /[\u06D6\u06D7\u06D8\u06DA]/.test(p.at(-1)!));
  const slices = autoTranslationBreaks(KURSI_TRANSLATION, weights, waqfEnd);
  const tWords = translationWords(KURSI_TRANSLATION);
  const tStarts = [0, ...(slices ?? []), tWords.length];
  const slice = (j: number) => tWords.slice(tStarts[j], tStarts[j + 1]).join(" ");
  const phraseStarting = (prefix: string) => phrases.findIndex((p) => p.join(" ").startsWith(prefix));
  const phraseEnding = (suffix: string) => phrases.findIndex((p) => p.join(" ").endsWith(suffix));

  it("never cuts before an illa word", () => {
    expect(breaks[0]).toBe(5);
    expect(breaks.some((b) => KURSI[b] === ILLA)).toBe(false);
  });

  it("pairs each Arabic phrase with its translation slice", () => {
    expect(slice(phraseEnding("نَوْمٌۭ ۚ"))).toBe("Neither drowsiness overtakes Him nor sleep.");
    expect(slice(phraseStarting("وَسِعَ"))).toBe("His Kursi extends over the heavens and the earth,");
    expect(slice(phraseStarting("وَلَا يَـُٔودُهُۥ"))).toBe("and their preservation tires Him not.");
    expect(slice(phraseStarting("وَهُوَ"))).toBe("And He is the Most High, the Most Great.");
    expect(slice(phraseEnding("شَآءَ ۚ")).endsWith("He wills.")).toBe(true);
  });
});

describe("autoTranslationBreaks", () => {
  it("breaks right before 'nor' for the example ayah", () => {
    const weights = [letters(ARABIC.slice(0, 5).join(" ")), letters(ARABIC.slice(5).join(" "))];
    const nor = translationWords(TRANSLATION).indexOf("nor");
    expect(autoTranslationBreaks(TRANSLATION, weights)).toEqual([nor]);
  });

  it("returns null when there are fewer words than phrases", () => {
    expect(autoTranslationBreaks("one", [3, 3])).toBeNull();
  });
});

describe("phraseBreaks", () => {
  it("uses the override words when they are valid", () => {
    const c = config({ phrases: { "1:1": { words: [4, 4, 9, 2] } } });
    expect(phraseBreaks(ayah(), c)).toEqual([2, 4]);
  });

  it("gives no breaks for png export", () => {
    expect(phraseBreaks(ayah(), config({ export: "png" }))).toEqual([]);
  });
});

describe("translationBreaks", () => {
  it("uses the override only when its translation id matches", () => {
    const withOverride = (id: string) => config({ phrases: { "1:1": { translation: { id, breaks: [4] } } } });
    expect(translationBreaks(ayah(), withOverride("en.sahih"))).toEqual([4]);
    expect(translationBreaks(ayah(), withOverride("en.other"))).toEqual([3]);
  });
});

describe("phraseSpans", () => {
  it("gives one phrase for png export", () => {
    const spans = phraseSpans(ayah(), config({ export: "png" }), 60, FPS);
    expect(spans).toHaveLength(1);
    expect(spans[0]!.text).toBe("w1 w2 w3 w4 w5 w6");
    expect(spans[0]!.end).toBe(true);
  });

  it("shows the full translation when it has too few words", () => {
    const spans = phraseSpans(ayah({ translation: "one" }), config(), 60, FPS);
    expect(spans.map((s) => s.translation)).toEqual(["one", "one"]);
  });

  it("gives a second span when a reciter repeats a phrase", () => {
    const timings = [
      { index: 1, text: "w1", startMs: 0, endMs: 100 },
      { index: 2, text: "w2", startMs: 100, endMs: 200 },
      { index: 3, text: "w3", startMs: 200, endMs: 300 },
      { index: 4, text: "w4", startMs: 300, endMs: 400 },
      { index: 5, text: "w5", startMs: 400, endMs: 500 },
      { index: 6, text: "w6", startMs: 500, endMs: 600 },
      { index: 1, text: "w1", startMs: 600, endMs: 700 },
    ];
    const spans = phraseSpans(ayah({ wordTimings: timings }), config(), 60, FPS);
    expect(spans.map((s) => [s.from, s.startFrame])).toEqual([
      [0, 0],
      [3, 9],
      [0, 18],
    ]);
  });

  it("estimates from letters when a phrase has no timing", () => {
    const timings = [
      { index: 1, text: "w1", startMs: 0, endMs: 100 },
      { index: 2, text: "w2", startMs: 100, endMs: 200 },
    ];
    const spans = phraseSpans(ayah({ wordTimings: timings }), config(), 60, FPS);
    expect(spans).toHaveLength(2);
    const share = letters(spans[0]!.text) / (letters(spans[0]!.text) + letters(spans[1]!.text));
    expect(spans[1]!.startFrame).toBe(Math.round(2 * share * FPS));
  });

  it("keeps frames contiguous from 0 to the slide length", () => {
    const duration = 75;
    const spans = phraseSpans(ayah(), config({ style: { phraseWords: 2 } }), duration, FPS);
    expect(spans[0]!.startFrame).toBe(0);
    expect(spans.at(-1)!.endFrame).toBe(duration);
    for (let i = 1; i < spans.length; i++) {
      expect(spans[i]!.startFrame).toBe(spans[i - 1]!.endFrame);
      expect(spans[i]!.endFrame - spans[i]!.startFrame).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("timeline in phrases mode", () => {
  it("fills phrases and drops tafsir pages", () => {
    const c = config({ tafsir: "ar-muyassar" });
    const clip = {
      surah: 1,
      surahName: "x",
      ayat: [ayah({ tafsir: "شرح طويل ".repeat(80) })],
    };
    const slide = buildTimeline(c, clip).slides[0]!;
    expect(slide.tafsirPages).toEqual([]);
    expect(slide.phrases?.length).toBe(2);
    expect(slide.phrases!.at(-1)!.endFrame).toBe(slide.durationInFrames);
  });
});

describe("hashConfig", () => {
  it("adds no keys for a config without the new fields", () => {
    const parsed = VideoConfigSchema.parse({ surah: 1, from: 1, to: 1, reciter: "Alafasy_128kbps" });
    expect(Object.keys(parsed)).not.toContain("phrases");
    expect(Object.keys(parsed.style)).not.toContain("phraseWords");
    expect(Object.keys(parsed.style)).not.toContain("mediaDim");
    expect(hashConfig(parsed)).toMatch(/^[0-9a-f]{16}$/);
  });
});
