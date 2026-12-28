import type { RangeKind, TimingConfig, VideoConfig } from "./schemas.js";

/** Ayat per surah, 1-114 (6236 in total), from AlQuran.cloud /meta. */
export const SURAH_AYAH_COUNTS = [
  7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110, 98, 135, 112, 78, 118, 64, 77, 227, 93, 88, 69,
  60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85, 54, 53, 89, 59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22, 24, 13, 14, 11,
  11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8, 8, 19,
  5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6,
] as const;

export const ayahCount = (surah: number) => SURAH_AYAH_COUNTS[surah - 1] ?? 0;

export type AyahRef = { surah: number; ayah: number };
export type ClipSegment = { surah: number; from: number; to: number };
type RangeConfig = Pick<VideoConfig, "surah" | "from" | "to"> & { toSurah?: number | null };

export const endSurah = (c: RangeConfig) => c.toSurah ?? c.surah;
export const spansSurahs = (c: RangeConfig) => endSurah(c) !== c.surah;

/** The clip split into one ayah range per surah. */
export function clipSegments(c: RangeConfig): ClipSegment[] {
  const last = endSurah(c);
  const out: ClipSegment[] = [];
  for (let s = c.surah; s <= last; s++) {
    out.push({ surah: s, from: s === c.surah ? c.from : 1, to: s === last ? c.to : ayahCount(s) });
  }
  return out;
}

export const clipAyahCount = (c: RangeConfig) => clipSegments(c).reduce((n, s) => n + s.to - s.from + 1, 0);

/** "surah:ayah" — unique across a multi-surah clip. */
export const ayahKey = (surah: number, ayah: number) => `${surah}:${ayah}`;

/** Hold override for an ayah; single-surah projects may still key them by ayah number alone. */
export function holdOverride(timing: TimingConfig, surah: number, ayah: number, clipSurah: number): number | undefined {
  const o = timing.ayahOverrides ?? {};
  return (o[ayahKey(surah, ayah)] ?? (surah === clipSurah ? o[String(ayah)] : undefined))?.holdSeconds;
}

/** The ayah just before `ref`, or null at 1:1. */
export function previousAyah(ref: AyahRef): AyahRef | null {
  if (ref.ayah > 1) return { surah: ref.surah, ayah: ref.ayah - 1 };
  if (ref.surah > 1) return { surah: ref.surah - 1, ayah: ayahCount(ref.surah - 1) };
  return null;
}

/** `opening`: the division's first words in the Uthmani text. */
export type QuranDivision = { n: number; start: AyahRef; end: AyahRef; opening?: string };
export type QuranDivisions = Record<Exclude<RangeKind, "surah">, QuranDivision[]>;

/** Turns the start of each division into [start, end] ranges (each ends just before the next begins). */
export function divisionsFromStarts(starts: AyahRef[]): QuranDivision[] {
  return starts.map((start, i) => {
    const next = starts[i + 1];
    const end = next ? previousAyah(next)! : { surah: 114, ayah: ayahCount(114) };
    return { n: i + 1, start, end };
  });
}

/** Config fields that select a division. */
export function divisionRange(kind: RangeKind, d: QuranDivision): Pick<VideoConfig, "surah" | "from" | "to" | "toSurah" | "range"> {
  return {
    surah: d.start.surah,
    from: d.start.ayah,
    toSurah: d.end.surah === d.start.surah ? null : d.end.surah,
    to: d.end.ayah,
    range: { kind, n: d.n },
  };
}

export function surahRange(surah: number): Pick<VideoConfig, "surah" | "from" | "to" | "toSurah" | "range"> {
  return { surah, from: 1, toSurah: null, to: ayahCount(surah), range: { kind: "surah", n: surah } };
}

/** Ayat that open with the ۞ quarter mark, by surah. The word-highlight timings were measured without it. */
const QUARTER_MARK_AYAT: Record<number, number[]> = {
  2: [26, 44, 60, 75, 92, 106, 124, 142, 158, 177, 189, 203, 219, 233, 243, 253, 263, 272, 283],
  3: [15, 33, 52, 75, 93, 113, 133, 153, 171, 186],
  4: [12, 24, 36, 58, 74, 88, 100, 114, 135, 148, 163],
  5: [12, 27, 41, 51, 67, 82, 97, 109],
  6: [13, 36, 59, 74, 95, 111, 127, 141, 151],
  7: [31, 47, 65, 88, 117, 142, 156, 171, 189],
  8: [22, 41, 61],
  9: [19, 34, 46, 60, 75, 93, 111, 122],
  10: [11, 26, 53, 71, 90],
  11: [6, 24, 41, 61, 84, 108],
  12: [7, 30, 53, 77, 101],
  13: [5, 19, 35],
  14: [10, 28],
  15: [49],
  16: [30, 51, 75, 90, 111],
  17: [23, 50, 70, 99],
  18: [17, 32, 51, 75, 99],
  19: [22, 59],
  20: [55, 83, 111],
  21: [29, 51, 83],
  22: [19, 38, 60],
  23: [36, 75],
  24: [21, 35, 53],
  25: [21, 53],
  26: [52, 111, 181],
  27: [27, 56, 82],
  28: [12, 29, 51, 76],
  29: [26, 46],
  30: [31, 54],
  31: [22],
  32: [11],
  33: [18, 31, 51, 60],
  34: [10, 24, 46],
  35: [15, 41],
  36: [28, 60],
  37: [22, 83, 145],
  38: [21, 52],
  39: [8, 32, 53],
  40: [21, 41, 66],
  41: [9, 25, 47],
  42: [13, 27, 51],
  43: [24, 57],
  44: [17],
  45: [12],
  46: [21],
  47: [10, 33],
  48: [18],
  49: [14],
  50: [27],
  51: [31],
  52: [24],
  53: [26],
  54: [9],
  56: [75],
  57: [16],
  58: [14],
  59: [11],
  60: [7],
  63: [4],
  70: [19],
  73: [20],
  76: [19],
  100: [9],
};

/** True when the clip includes an ayah that opens with the ۞ quarter mark. */
export function opensWithQuarterMark(c: RangeConfig): boolean {
  return clipSegments(c).some((s) => QUARTER_MARK_AYAT[s.surah]?.some((a) => a >= s.from && a <= s.to) ?? false);
}
