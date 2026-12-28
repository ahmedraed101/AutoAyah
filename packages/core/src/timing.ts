import { ASPECT_RATIOS, FPS, READING_SPEEDS, type AspectRatio } from "./constants.js";
import { phraseSpans, type PhraseSpan } from "./phrases.js";
import { holdOverride } from "./ranges.js";
import { isMushafMode, type ResolvedAyah, type ResolvedClip, type VideoConfig } from "./schemas.js";

export type Slide = {
  ayah: ResolvedAyah;
  startFrame: number;
  durationInFrames: number;
  durationInSeconds: number;
  tafsirPages: string[];
  /** Phrases mode only: the ayah's phrases with their frames inside this slide. */
  phrases?: PhraseSpan[];
  /** Slide index where this ayah's tafsir passage begins; ayat of one passage share it. */
  tafsirGroup?: number;
  /** This slide's offset (frames) within its passage's page timeline; absent when the slide stands alone. */
  tafsirPageOffset?: number;
  /** Total frames of the passage's page timeline; absent when the slide stands alone. */
  tafsirPagesFrames?: number;
  backgroundIndex: number;
};

export type Timeline = {
  slides: Slide[];
  totalFrames: number;
  totalSeconds: number;
  width: number;
  height: number;
  fps: number;
  warnings: string[];
};

/** Pause added after each ayah when every ayah is its own file (those files already end in ~0.5 s of the reciter's own pause). */
export const DEFAULT_AYAH_GAP_SECONDS = 0.15;

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** Split long tafsir into pages that fit on a card (~240 chars of Arabic at a readable size). */
export function paginateTafsir(text: string, maxChars = 240): string[] {
  if (!text) return [];
  if (text.length <= maxChars) return [text];
  const parts: string[] = [];
  let remaining = text.trim();
  // Balance page sizes so the last page isn't a short orphan.
  const target = Math.ceil(remaining.length / Math.ceil(remaining.length / maxChars));
  while (remaining.length > maxChars) {
    const window = remaining.slice(0, Math.min(maxChars, Math.round(target * 1.15)) + 1);
    // Prefer ending on a sentence, then a clause, then a word.
    const sentence = Math.max(...[".", "؟", "!", ":"].map((p) => window.lastIndexOf(p)));
    const clause = Math.max(...["،", "؛", ","].map((p) => window.lastIndexOf(p)));
    // A natural break only wins if it keeps pages roughly even; lopsided cards look half-empty.
    let cut =
      sentence >= target * 0.85 ? sentence + 1 : clause >= target * 0.85 ? clause + 1 : window.lastIndexOf(" ");
    if (cut < maxChars * 0.4) cut = window.lastIndexOf(" ") > 0 ? window.lastIndexOf(" ") : maxChars;
    parts.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

/** Characters of tafsir that fit on one card at a readable size, per canvas shape. */
const TAFSIR_PAGE_CHARS: Record<AspectRatio, number> = { "9:16": 400, "16:9": 380, "1:1": 230, "4:5": 280 };
const MUSHAF_TAFSIR_PAGE_CHARS = 240;
/** Tafsir size the page lengths above are tuned for; area per character grows with the square of the size. */
const TAFSIR_BASE_SIZE = 60;

const tafsirPageChars = (chars: number, size: number) => Math.max(80, Math.round(chars * (TAFSIR_BASE_SIZE / size) ** 2));

function readingSeconds(tafsir: string | undefined, speed: keyof typeof READING_SPEEDS): number {
  if (!tafsir) return 0;
  const wpm = READING_SPEEDS[speed];
  return (words(tafsir) / wpm) * 60;
}

/** Seconds an ayah is held before any reading pause: its recitation, or an explicit hold override. */
function baseSeconds(ayah: ResolvedAyah, config: VideoConfig): number {
  const override = holdOverride(config.timing, ayah.surah ?? config.surah, ayah.number, config.surah);
  return override != null ? Math.max(ayah.audioSeconds, override) : ayah.audioSeconds;
}

/** A tafsir passage covering several consecutive ayat (same surah, same text) shows once across them. */
function passagesOf(ayat: ResolvedAyah[], config: VideoConfig): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  ayat.forEach((ayah, i) => {
    const last = out[out.length - 1];
    if (last && last.to === i - 1 && ayah.tafsir && ayat[last.from]!.tafsir === ayah.tafsir && (ayat[last.from]!.surah ?? config.surah) === (ayah.surah ?? config.surah)) {
      last.to = i;
    } else out.push({ from: i, to: i });
  });
  return out;
}

export function buildTimeline(config: VideoConfig, clip: ResolvedClip): Timeline {
  const warnings: string[] = [];
  const aspect = ASPECT_RATIOS[config.aspectRatio as AspectRatio] ?? ASPECT_RATIOS["9:16"];

  if (isMushafMode(config.mode) && clip.ayat.some((a) => !a.page && !a.basmalaIntro)) {
    warnings.push("Mushaf page data is missing for some ayat. Those slides use Ayah + Tafsir.");
  }
  if (!clip.draft && (config.mode === "wordHighlight" || config.mode === "mushafWords")) {
    const missing = clip.ayat.filter((a) => !a.basmalaIntro && !a.wordTimings?.length).length;
    if (missing) {
      warnings.push(`${missing} ayah(s) lack word timings for this reciter. Those ayat show no word highlight.`);
    }
  }

  const gap = clip.audioGapSeconds ?? DEFAULT_AYAH_GAP_SECONDS;
  // Phrases mode draws no tafsir, so its ayat carry none: no pages, reading pauses or passages.
  const phrasesMode = config.mode === "phrases";
  const ayat: ResolvedAyah[] = phrasesMode ? clip.ayat.map(({ tafsir: _tafsir, ...ayah }) => ayah) : clip.ayat;
  const passages = passagesOf(ayat, config);

  const hold = ayat.map((a) => baseSeconds(a, config));
  if (config.timing.mode === "reading") {
    // One reading pause per passage, spread over its ayat in proportion to their holds; overridden ayat keep theirs.
    for (const p of passages) {
      const read = readingSeconds(ayat[p.from]!.tafsir, config.timing.readingSpeed);
      const free: number[] = [];
      let total = 0;
      for (let i = p.from; i <= p.to; i++) {
        if (holdOverride(config.timing, ayat[i]!.surah ?? config.surah, ayat[i]!.number, config.surah) == null) {
          free.push(i);
          total += hold[i]!;
        }
      }
      if (free.length && read > total) {
        const factor = read / total;
        for (const i of free) hold[i] = hold[i]! * factor;
      }
    }
  }

  // A sound-only Basmalah plays while its ayah is already on screen, so it extends that slide alone —
  // for the video's opening and for every later surah the range enters.
  ayat.forEach((ayah, i) => {
    if (ayah.basmalaLead?.seconds) hold[i]! += ayah.basmalaLead.seconds;
  });

  const pageChars = isMushafMode(config.mode) ? MUSHAF_TAFSIR_PAGE_CHARS : (TAFSIR_PAGE_CHARS[config.aspectRatio as AspectRatio] ?? 240);
  const pageBudget = tafsirPageChars(pageChars, config.style.tafsirFontSize ?? TAFSIR_BASE_SIZE);

  const slides: Slide[] = [];
  let frame = 0;
  let seconds = 0;
  ayat.forEach((ayah, i) => {
    // Slides are placed on the running total so frame rounding never opens a gap between back-to-back ayat.
    seconds += Math.max(0.5, hold[i]! + (ayah.run ? 0 : gap));
    const durationInFrames = Math.max(1, Math.round(seconds * FPS) - frame);
    const durationInSeconds = durationInFrames / FPS;

    // Background segments are numbered within the first surah; later surahs keep the last matching one.
    const inFirstSurah = (ayah.surah ?? config.surah) === config.surah;
    const bgIndex = inFirstSurah
      ? Math.max(0, config.backgrounds.findIndex((b) => ayah.number >= b.fromAyah && ayah.number <= b.toAyah))
      : (slides[slides.length - 1]?.backgroundIndex ?? 0);

    slides.push({
      ayah,
      startFrame: frame,
      durationInFrames,
      durationInSeconds,
      tafsirPages: paginateTafsir(ayah.tafsir ?? "", pageBudget),
      backgroundIndex: bgIndex === -1 ? 0 : bgIndex,
      ...(phrasesMode ? { phrases: phraseSpans(ayah, config, durationInFrames, FPS) } : {}),
    });
    frame += durationInFrames;
  });

  // Ayat of one passage share its pages, timed across the passage as a whole — one show, divided by its time.
  for (const p of passages) {
    const first = slides[p.from]!;
    const spanFrames = slides[p.to]!.startFrame + slides[p.to]!.durationInFrames - first.startFrame;
    for (let i = p.from; i <= p.to; i++) {
      slides[i]!.tafsirPages = first.tafsirPages;
      slides[i]!.tafsirGroup = p.from;
      if (p.to > p.from) {
        slides[i]!.tafsirPageOffset = slides[i]!.startFrame - first.startFrame;
        slides[i]!.tafsirPagesFrames = spanFrames;
      }
    }
  }

  return {
    slides,
    totalFrames: Math.max(1, frame),
    totalSeconds: frame / FPS,
    width: aspect.width,
    height: aspect.height,
    fps: FPS,
    warnings,
  };
}

export function totalFrames(timeline: Timeline): number {
  return timeline.totalFrames;
}

export function toArabicDigits(n: number): string {
  return String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]!);
}
