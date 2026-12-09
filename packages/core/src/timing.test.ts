import { describe, expect, it } from "vitest";
import { VideoConfigSchema } from "./schemas.js";
import { DEFAULT_AYAH_GAP_SECONDS, buildTimeline, paginateTafsir } from "./timing.js";
import type { ResolvedAyah, ResolvedClip } from "./schemas.js";

const clip: ResolvedClip = {
  surah: 1,
  surahName: "الفاتحة",
  ayat: [
    {
      number: 1,
      text: "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ",
      tafsir: "أبدأ قراءة القرآن باسم الله مستعينا به",
      audioUrl: "https://example.com/1.mp3",
      audioSeconds: 4,
    },
    {
      number: 2,
      text: "ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَٰلَمِينَ",
      tafsir: "جميع أنواع المحامد ثابتة لله وحده",
      audioUrl: "https://example.com/2.mp3",
      audioSeconds: 3,
    },
  ],
};

describe("paginateTafsir", () => {
  it("keeps short text as one page", () => {
    expect(paginateTafsir("short")).toEqual(["short"]);
  });

  it("splits long text", () => {
    const long = Array.from({ length: 80 }, () => "كلمة").join(" ");
    const pages = paginateTafsir(long, 40);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.join(" ").replace(/\s+/g, " ")).toContain("كلمة");
  });
});

describe("buildTimeline", () => {
  it("continuous uses audio durations", () => {
    const config = VideoConfigSchema.parse({
      surah: 1,
      from: 1,
      to: 2,
      reciter: "Alafasy_128kbps",
      mode: "ayah",
      timing: { mode: "continuous" },
    });
    const tl = buildTimeline(config, clip);
    expect(tl.slides).toHaveLength(2);
    expect(tl.slides[0]!.durationInSeconds).toBeCloseTo(4 + DEFAULT_AYAH_GAP_SECONDS, 1);
    expect(tl.totalFrames).toBeGreaterThan(0);
  });

  it("adds no gap when the ayat are cut from one recording, and leaves no rounding gaps", () => {
    const config = VideoConfigSchema.parse({ surah: 1, from: 1, to: 2, reciter: "qdcch-97", mode: "ayah" });
    const odd = { ...clip, audioGapSeconds: 0, ayat: clip.ayat.map((a) => ({ ...a, audioSeconds: a.audioSeconds + 0.017 })) };
    const tl = buildTimeline(config, odd);
    expect(tl.slides[1]!.startFrame).toBe(tl.slides[0]!.durationInFrames);
    expect(tl.totalSeconds).toBeCloseTo(7.034, 1);
  });

  it("reading mode can extend beyond audio", () => {
    const longTafsir = Array.from({ length: 100 }, () => "كلمة").join(" ");
    const longClip: ResolvedClip = {
      ...clip,
      ayat: [{ ...clip.ayat[0]!, tafsir: longTafsir, audioSeconds: 2 }],
    };
    const config = VideoConfigSchema.parse({
      surah: 1,
      from: 1,
      to: 1,
      reciter: "Alafasy_128kbps",
      mode: "ayahTafsir",
      timing: { mode: "reading", readingSpeed: "verySlow" },
    });
    const tl = buildTimeline(config, longClip);
    expect(tl.slides[0]!.durationInSeconds).toBeGreaterThan(2.5);
  });

  it("ayah override wins", () => {
    const config = VideoConfigSchema.parse({
      surah: 1,
      from: 1,
      to: 1,
      reciter: "Alafasy_128kbps",
      mode: "ayah",
      timing: { mode: "continuous", ayahOverrides: { "1": { holdSeconds: 12 } } },
    });
    const tl = buildTimeline(config, { ...clip, ayat: [clip.ayat[0]!] });
    expect(tl.slides[0]!.durationInSeconds).toBeCloseTo(12, 0);
  });
});

describe("buildTimeline tafsir passages", () => {
  const ayahOf = (number: number, tafsir: string | undefined, audioSeconds: number): ResolvedAyah => ({
    number,
    text: `آية ${number}`,
    tafsir,
    audioUrl: `https://example.com/${number}.mp3`,
    audioSeconds,
  });

  it("gives the ayat of one passage its pages, timed across the passage", () => {
    // Long enough for two card pages; ayat 1-3 explain together, ayah 4 stands alone.
    const passage = Array.from({ length: 100 }, () => "كلمة").join(" ");
    const passageClip: ResolvedClip = {
      surah: 37,
      surahName: "الصافات",
      ayat: [ayahOf(1, passage, 8), ayahOf(2, passage, 5), ayahOf(3, passage, 4), ayahOf(4, "تفسير مستقل", 6)],
    };
    const config = VideoConfigSchema.parse({
      surah: 37,
      from: 1,
      to: 4,
      reciter: "Alafasy_128kbps",
      mode: "ayah",
      timing: { mode: "continuous" },
    });
    const tl = buildTimeline(config, passageClip);
    const [a, b, c, d] = tl.slides;
    expect(a!.tafsirPages).toEqual(b!.tafsirPages);
    expect(b!.tafsirPages).toEqual(c!.tafsirPages);
    expect(a!.tafsirPages.length).toBeGreaterThan(1);
    expect([a!.tafsirGroup, b!.tafsirGroup, c!.tafsirGroup]).toEqual([0, 0, 0]);
    expect(d!.tafsirGroup).toBe(3);
    expect(a!.tafsirPageOffset).toBe(0);
    expect(b!.tafsirPageOffset).toBe(a!.durationInFrames);
    expect(c!.tafsirPageOffset).toBe(a!.durationInFrames + b!.durationInFrames);
    expect(c!.tafsirPagesFrames).toBe(a!.durationInFrames + b!.durationInFrames + c!.durationInFrames);
    expect(d!.tafsirPageOffset).toBeUndefined();
    expect(d!.tafsirPagesFrames).toBeUndefined();
  });

  it("holds the reading pause once per passage, spread over its ayat", () => {
    // 24 words at 120 wpm = 12 s for the whole passage — 4 s per ayah, not 12 s per ayah.
    const passage = Array.from({ length: 24 }, () => "كلمة").join(" ");
    const passageClip: ResolvedClip = {
      surah: 37,
      surahName: "الصافات",
      ayat: [ayahOf(1, passage, 2), ayahOf(2, passage, 2), ayahOf(3, passage, 2)],
    };
    const config = VideoConfigSchema.parse({
      surah: 37,
      from: 1,
      to: 3,
      reciter: "Alafasy_128kbps",
      mode: "ayahTafsir",
      timing: { mode: "reading", readingSpeed: "verySlow" },
    });
    const tl = buildTimeline(config, passageClip);
    expect(tl.slides[0]!.durationInSeconds).toBeCloseTo(4 + DEFAULT_AYAH_GAP_SECONDS, 1);
    expect(tl.slides[1]!.durationInSeconds).toBeCloseTo(4 + DEFAULT_AYAH_GAP_SECONDS, 1);
    expect(tl.slides[1]!.durationInSeconds).toBeLessThan(12);
    expect(tl.totalSeconds).toBeLessThan(13);
    expect(tl.slides[1]!.ayah.tafsir).toBe(passage);
  });
});

describe("buildTimeline basmala opening", () => {
  const intro: ResolvedAyah = {
    number: 0,
    basmalaIntro: true,
    text: "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ",
    audioUrl: "",
    audioSeconds: 4,
  };
  const ayahOf = (number: number, extra: Partial<ResolvedAyah> = {}): ResolvedAyah => ({
    number,
    text: `آية ${number}`,
    audioUrl: "",
    audioSeconds: 5,
    ...extra,
  });
  const clipOf = (ayat: ResolvedAyah[]): ResolvedClip => ({ surah: 37, surahName: "الصافات", ayat });

  it("plays the opening before the first ayah", () => {
    const config = VideoConfigSchema.parse({ surah: 37, from: 1, to: 2, reciter: "Alafasy_128kbps", mode: "ayah" });
    const tl = buildTimeline(config, clipOf([intro, ayahOf(1), ayahOf(2)]));
    expect(tl.slides[0]!.ayah.basmalaIntro).toBe(true);
    expect(tl.slides[0]!.durationInSeconds).toBeCloseTo(4 + DEFAULT_AYAH_GAP_SECONDS, 1);
    expect(tl.slides[1]!.ayah.number).toBe(1);
    expect(tl.slides[1]!.startFrame).toBe(tl.slides[0]!.durationInFrames);
  });

  it("never counts the opening as an ayah missing timings or a page", () => {
    const base = { surah: 37, from: 1, to: 1, reciter: "qdc-7" };
    const highlight = buildTimeline(
      VideoConfigSchema.parse({ ...base, mode: "wordHighlight" }),
      clipOf([intro, ayahOf(1, { wordTimings: [{ index: 1, text: "آية", startMs: 0, endMs: 900 }] })]),
    );
    expect(highlight.warnings).toEqual([]);
    const mushaf = buildTimeline(
      VideoConfigSchema.parse({ ...base, mode: "mushafPage" }),
      clipOf([intro, ayahOf(1, { page: 446 })]),
    );
    expect(mushaf.warnings).toEqual([]);
  });

  it("plays a sound-only lead inside the slide it opens, not as a slide of its own", () => {
    const config = VideoConfigSchema.parse({ surah: 37, from: 1, to: 2, reciter: "Alafasy_128kbps", mode: "ayah" });
    const tl = buildTimeline(
      config,
      clipOf([ayahOf(1, { basmalaLead: { audioUrl: "/media/audio/x/001001.mp3", seconds: 6 } }), ayahOf(2)]),
    );
    expect(tl.slides[0]!.ayah.basmalaIntro).toBeUndefined();
    expect(tl.slides[0]!.durationInSeconds).toBeCloseTo(6 + 5 + DEFAULT_AYAH_GAP_SECONDS, 1);
    expect(tl.slides[1]!.durationInSeconds).toBeCloseTo(5 + DEFAULT_AYAH_GAP_SECONDS, 1);
  });

  it("extends only the slide of a later surah the clip crosses into", () => {
    const config = VideoConfigSchema.parse({ surah: 37, from: 1, to: 2, reciter: "Alafasy_128kbps", mode: "ayah" });
    const lead = { audioUrl: "/media/audio/x/001001.mp3", seconds: 6 };
    const tl = buildTimeline(
      config,
      clipOf([ayahOf(1), ayahOf(1, { surah: 38, basmalaLead: lead }), ayahOf(2, { surah: 38 })]),
    );
    expect(tl.slides[0]!.durationInSeconds).toBeCloseTo(5 + DEFAULT_AYAH_GAP_SECONDS, 1);
    expect(tl.slides[1]!.durationInSeconds).toBeCloseTo(6 + 5 + DEFAULT_AYAH_GAP_SECONDS, 1);
    expect(tl.slides[2]!.durationInSeconds).toBeCloseTo(5 + DEFAULT_AYAH_GAP_SECONDS, 1);
  });
});
