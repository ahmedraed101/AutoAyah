import { opensWithQuarterMark } from "./ranges.js";
import type { VideoConfig } from "./schemas.js";

/** Stable JSON stringify for hashing configs. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

/** 64-bit (cyrb53-style, two 32-bit lanes) hash as hex — no Node crypto so core stays isomorphic. */
export function hashConfig(config: VideoConfig): string {
  // `range` is only a label, and a null `toSurah` is the single-surah default; neither changes the video.
  const { range: _range, toSurah, ...rest } = config;
  // Video backgrounds rendered before they blended their repeats; `repeat` keeps those renders from being reused.
  const repeat = config.backgrounds?.some((b) => b.type === "video") ? { repeat: "blend" } : {};
  // Phrases mode never shows tafsir, so a stored tafsir does not change the video.
  const tafsir = config.mode === "phrases" ? { tafsir: null } : {};
  // Word-highlight renders of quarter-marked ayat were one word off before the timings were fixed.
  const words = config.mode === "wordHighlight" && opensWithQuarterMark(config) ? { words: "marked" } : {};
  const s = stableStringify({ ...rest, ...repeat, ...tafsir, ...words, ...(toSurah == null ? {} : { toSurah }) });
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}
