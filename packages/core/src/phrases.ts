import { ayahKey } from "./ranges.js";
import type { ResolvedAyah, VideoConfig } from "./schemas.js";

export const DEFAULT_PHRASE_WORDS = 6;
export const DEFAULT_PHRASE_DIM = 0.5;

export type PhraseSpan = {
  text: string;
  translation?: string;
  /** Word indexes [from, to) of the ayah. */
  from: number;
  to: number;
  /** Frames local to the slide; contiguous and covering 0..durationInFrames. */
  startFrame: number;
  endFrame: number;
  /** This phrase holds the ayah's last word. */
  end: boolean;
};

/** Waqf (pause) marks: sounds that stop, not the "don't stop" mark U+06D9 or U+06DB. */
const WAQF = /[\u06D6\u06D7\u06D8\u06DA]/;
const CONTINUATIONS = new Set(["and", "nor", "but", "or", "who", "so", "then", "for", "that", "while", "when"]);
const STRONG_END = /[.;:?!؟؛۔]["'”’»)\]]*$/;
const WEAK_END = /[,،—]["'”’»)\]]*$/;

/** Particles that lean on the word after them; a phrase never ends on one. */
const PARTICLES = new Set(
  "لا ما من في علي الي عن ان لم لن لما الا ذا الذي التي الذين اذا اذ لو ثم او ام حتي كل بين عند غير يا ايها يايها ليس كان قد هل كما كي لكن مع بعد قبل بما مما فيما عما انما لعل بل".split(
    " ",
  ),
);

const splitWords = (text: string) => text.trim().split(/\s+/).filter(Boolean);
const letterCount = (s: string) => [...s.replace(/[\p{M}\s]/gu, "")].length;

/** Letters only, with alef and ya variants folded, so one word matches however it is written. */
const skeleton = (word: string) =>
  word
    .replace(/\p{M}|\u0640/gu, "")
    .replace(/[\u0671\u0623\u0625\u0622]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .replace(/[^\u0621-\u064A]/g, "");
const stripConjunction = (s: string) => (/^[وف]/.test(s) ? s.slice(1) : s);

/** A cut before word i would split "illa" (except) from what it qualifies, or leave a particle at a phrase end. */
function forbiddenBoundary(words: string[], i: number): boolean {
  if (stripConjunction(skeleton(words[i]!)) === "الا") return true;
  const prev = skeleton(words[i - 1]!);
  return PARTICLES.has(prev) || PARTICLES.has(stripConjunction(prev));
}

/** Word indexes (0-based) that start a new phrase, so each phrase is at most `maxWords` long where it can be. */
export function autoPhraseBreaks(words: string[], maxWords: number): number[] {
  const n = words.length;
  if (n < 2) return [];

  // Cut after every waqf word, then fold tiny chunks into a neighbour that still fits.
  const chunks: [number, number][] = [];
  let from = 0;
  for (let i = 0; i < n - 1; i++) {
    if (WAQF.test(words[i]!)) {
      chunks.push([from, i + 1]);
      from = i + 1;
    }
  }
  chunks.push([from, n]);
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < chunks.length; i++) {
      const [a, b] = chunks[i]!;
      if (b - a >= 2) continue;
      const prev = i > 0 ? chunks[i - 1] : undefined;
      const next = chunks[i + 1];
      if (prev && b - a + prev[1] - prev[0] <= maxWords) {
        chunks.splice(i - 1, 2, [prev[0], b]);
        merged = true;
        break;
      }
      if (next && b - a + next[1] - next[0] <= maxWords) {
        chunks.splice(i, 2, [a, next[1]]);
        merged = true;
        break;
      }
    }
  }

  const cuts = chunks.slice(1).map(([a]) => a);
  const split = (from: number, to: number) => {
    const size = to - from;
    if (size <= maxWords) return;
    const both = size >= 4;
    let best = -1;
    let bestScore = Infinity;
    for (let i = both ? from + 2 : from + 1; i <= (both ? to - 2 : to - 1); i++) {
      if (forbiddenBoundary(words, i)) continue;
      const score = Math.abs(i - from - size / 2) / size - (words[i]!.startsWith("و") ? 0.2 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    // No allowed cut: the chunk stays whole and wraps on screen.
    if (best < 0) return;
    split(from, best);
    cuts.push(best);
    split(best, to);
  };
  for (const [a, b] of chunks) split(a, b);

  return [...new Set(cuts)].sort((x, y) => x - y);
}

export function translationWords(text: string): string[] {
  return splitWords(text);
}

/**
 * Word indexes that split a translation into one slice per Arabic phrase, placed by where each phrase's share of
 * the letters falls. Null when the translation has fewer words than there are phrases.
 */
export function autoTranslationBreaks(text: string, weights: number[], waqfEnd: boolean[] = []): number[] | null {
  const words = translationWords(text);
  const p = weights.length;
  if (words.length < p) return null;
  if (p <= 1) return [];
  const n = words.length;

  // Words inside [brackets] are translator additions and take no room in the position measure.
  const pos = [0];
  let open = false;
  for (const w of words) {
    const wasOpen = open;
    for (const ch of w) {
      if (ch === "[") open = true;
      else if (ch === "]") open = false;
    }
    const bracketed = wasOpen || w.includes("[") || w.includes("]");
    pos.push(pos[pos.length - 1]! + (bracketed ? 0 : letterCount(w)));
  }
  const total = pos[n]!;
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const share = (k: number) => (total > 0 ? pos[k]! / total : k / n);
  const avg = 1 / p;

  // Break j sits before word k; the cost weighs position error against punctuation and conjunction cues.
  const targets: number[] = [];
  let cumulative = 0;
  for (let j = 0; j < p - 1; j++) {
    cumulative += weights[j]!;
    targets.push(weightSum > 0 ? cumulative / weightSum : (j + 1) / p);
  }
  const breakCost = (j: number, k: number) => {
    let cost = Math.abs(share(k) - targets[j]!) / avg;
    const prev = words[k - 1]!;
    if (STRONG_END.test(prev)) cost -= waqfEnd[j] ? 0.7 : 0.2;
    else if (WEAK_END.test(prev)) cost -= 0.4;
    if (CONTINUATIONS.has(words[k]!.toLowerCase().replace(/^["'“‘(\[]+/, ""))) cost -= 0.15;
    return cost;
  };
  // A one-word slice of a long Arabic phrase reads badly.
  const sliceCost = (s: number, from: number, to: number) => (to - from === 1 && weights[s]! > 4 ? 0.6 : 0);
  // Break j may sit at k only when every slice keeps at least one word.
  const lo = (j: number) => j + 1;
  const hi = (j: number) => n - (p - 1 - j);

  let dp = new Array<number>(n + 1).fill(Infinity);
  for (let k = lo(0); k <= hi(0); k++) dp[k] = breakCost(0, k) + sliceCost(0, 0, k);
  const parents: number[][] = [];
  for (let j = 1; j < p - 1; j++) {
    const next = new Array<number>(n + 1).fill(Infinity);
    const parent = new Array<number>(n + 1).fill(-1);
    for (let k = lo(j); k <= hi(j); k++) {
      const own = breakCost(j, k);
      for (let a = lo(j - 1); a < k; a++) {
        const c = dp[a]! + sliceCost(j, a, k) + own;
        if (c < next[k]!) {
          next[k] = c;
          parent[k] = a;
        }
      }
    }
    parents.push(parent);
    dp = next;
  }

  let last = -1;
  let lastCost = Infinity;
  for (let a = lo(p - 2); a <= hi(p - 2); a++) {
    const c = dp[a]! + sliceCost(p - 1, a, n);
    if (c < lastCost) {
      lastCost = c;
      last = a;
    }
  }
  if (last < 0) return null;

  const breaks = new Array<number>(p - 1);
  breaks[p - 2] = last;
  for (let j = p - 2; j >= 1; j--) breaks[j - 1] = parents[j - 1]![breaks[j]!]!;
  return breaks;
}

const ayahWords = (ayah: ResolvedAyah) => ayah.words ?? splitWords(ayah.text);

/** Phrase breaks for one ayah: word indexes where a new phrase starts. */
export function phraseBreaks(ayah: ResolvedAyah, config: VideoConfig): number[] {
  if (ayah.basmalaIntro || config.export === "png") return [];
  const words = ayahWords(ayah);
  const n = words.length;
  const override = config.phrases?.[ayahKey(ayah.surah ?? config.surah, ayah.number)]?.words;
  if (override) {
    return [...new Set(override.filter((b) => b >= 1 && b <= n - 1))].sort((a, b) => a - b);
  }
  return autoPhraseBreaks(words, config.style.phraseWords ?? DEFAULT_PHRASE_WORDS);
}

/** Translation breaks for one ayah, or null when it has no translation or too few words for its phrases. */
export function translationBreaks(ayah: ResolvedAyah, config: VideoConfig): number[] | null {
  if (!ayah.translation) return null;
  const words = ayahWords(ayah);
  const breaks = phraseBreaks(ayah, config);
  const starts = [0, ...breaks, words.length];
  const weights = starts.slice(0, -1).map((from, i) => letterCount(words.slice(from, starts[i + 1]).join(" ")));

  const tw = translationWords(ayah.translation).length;
  const override = config.phrases?.[ayahKey(ayah.surah ?? config.surah, ayah.number)]?.translation;
  if (
    override &&
    override.id === config.translation &&
    override.breaks.length === breaks.length &&
    override.breaks.every((b, i) => b >= 1 && b <= tw - 1 && (i === 0 || b > override.breaks[i - 1]!))
  ) {
    return override.breaks;
  }
  const waqfEnd = starts.slice(0, -1).map((_, i) => WAQF.test(words[starts[i + 1]! - 1] ?? ""));
  return autoTranslationBreaks(ayah.translation, weights, waqfEnd);
}

/** Phrases of one ayah in time order, each with its frame range inside a slide of `durationInFrames`. */
export function phraseSpans(ayah: ResolvedAyah, config: VideoConfig, durationInFrames: number, fps: number): PhraseSpan[] {
  const words = ayahWords(ayah);
  const n = words.length;
  const breaks = phraseBreaks(ayah, config);
  const starts = [0, ...breaks, n];
  const phrases = starts.slice(0, -1).map((from, i) => ({ from, to: starts[i + 1]! }));
  const P = phrases.length;
  const phraseText = (i: number) => (breaks.length ? words.slice(phrases[i]!.from, phrases[i]!.to).join(" ") : ayah.text);
  const phraseWeight = (i: number) => letterCount(phraseText(i));

  const translation = ayah.translation;
  const tBreaks = translation ? translationBreaks(ayah, config) : null;
  const tWords = translation ? translationWords(translation) : [];
  const translationOf = (i: number): string | undefined => {
    if (!translation) return undefined;
    if (tBreaks === null) return translation;
    const tStarts = [0, ...tBreaks, tWords.length];
    return tWords.slice(tStarts[i], tStarts[i + 1]).join(" ");
  };

  const phraseOfWord = (w: number) => phrases.findIndex((p) => w >= p.from && w < p.to);
  const timings = (ayah.wordTimings ?? []).filter((t) => t.index >= 1 && t.index <= n).sort((a, b) => a.startMs - b.startMs);
  const covered = new Set(timings.map((t) => phraseOfWord(t.index - 1)));

  // Each change of phrase opens a span, so a repeated phrase gets a second one.
  let cues: { phrase: number; frame: number }[];
  if (covered.size === P) {
    cues = [];
    let current = -1;
    for (const t of timings) {
      const phrase = phraseOfWord(t.index - 1);
      if (phrase !== current) {
        cues.push({ phrase, frame: Math.round((t.startMs / 1000) * fps) });
        current = phrase;
      }
    }
  } else {
    // No usable word timings: spread the recitation over the phrases by their letters.
    const lead = ayah.basmalaLead?.seconds ?? 0;
    const weights = phrases.map((_, i) => phraseWeight(i));
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    let before = 0;
    cues = phrases.map((_, i) => {
      const share = totalWeight > 0 ? before / totalWeight : i / P;
      before += weights[i]!;
      return { phrase: i, frame: Math.round((lead + ayah.audioSeconds * share) * fps) };
    });
  }

  const N = cues.length;
  const frames = cues.map((c, i) => (i === 0 ? 0 : c.frame));
  for (let i = 1; i < N; i++) {
    frames[i] = Math.min(Math.max(frames[i]!, frames[i - 1]! + 1), durationInFrames - (N - i));
  }

  return cues.map((c, i) => {
    const { from, to } = phrases[c.phrase]!;
    const translated = translationOf(c.phrase);
    return {
      text: phraseText(c.phrase),
      ...(translated !== undefined ? { translation: translated } : {}),
      from,
      to,
      startFrame: frames[i]!,
      endFrame: i + 1 < N ? frames[i + 1]! : durationInFrames,
      end: !ayah.basmalaIntro && to === n,
    };
  });
}
