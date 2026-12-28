import { isMushafMode, isMushafSpread, longEnoughPart, needsWordTimings, usedSeconds, type BackgroundChange, type BackgroundSegment, type MediaTrim, type Slide, type Timeline, type Transition, type VideoConfig } from "@autoayah/core";
import type { CompositionProps } from "../types";

export const PAGE_FADE_FRAMES = 8;
/** Each slide fades out and the next fades in over this many frames; the fade-out sits in the reciter's pause after the last word. */
export const SLIDE_FADE_FRAMES = 10;

/** First frame where a slide is fully faded in: where to land when jumping to an ayah. */
export const restFrame = (slide: { startFrame: number; durationInFrames: number }) =>
  Math.min(slide.startFrame + Math.max(PAGE_FADE_FRAMES, SLIDE_FADE_FRAMES), slide.startFrame + slide.durationInFrames - 1);

type MushafPage = NonNullable<CompositionProps["mushafPages"]>[number];

const ramp = (local: number, frames: number) => (frames ? Math.min(1, Math.max(0, local / frames)) : 1);
export const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
/** Eased 0→1 over `frames` from the start of an interval (`inT`) and 1→0 over `frames` before its end (`outT`). */
const edges = (local: number, duration: number, fadeIn: boolean, fadeOut: boolean) => {
  const frames = Math.max(1, Math.min(SLIDE_FADE_FRAMES, Math.floor(duration / 3)));
  return { inT: smooth(fadeIn ? ramp(local, frames) : 1), outT: smooth(fadeOut ? ramp(duration - local, frames) : 1) };
};
const fadeInOut = (local: number, duration: number, fadeIn: boolean, fadeOut: boolean) => {
  const { inT, outT } = edges(local, duration, fadeIn, fadeOut);
  return Math.min(inT, outT);
};

/** Word index being recited, from the reciter's word timings; -1 (nothing lit) when the ayah has none. */
export function wordIndexAt(slide: Slide, localFrame: number, fps: number): number {
  const ms = (localFrame / fps) * 1000;
  const timings = slide.ayah.wordTimings;
  if (!timings?.length) return -1;
  const hit = timings.find((t) => ms >= t.startMs && ms < t.endMs);
  if (hit) return hit.index - 1;
  const before = timings.filter((t) => t.endMs <= ms);
  return before.length ? before[before.length - 1]!.index - 1 : -1;
}

/** Tafsir pages share their passage's time in proportion to their length, with a short cross-fade. A passage that
 * explains several ayat carries its pages across all of them, so the position runs on the passage, not the slide. */
function tafsirPageAt(slide: Slide, localFrame: number): { index: number; opacity: number } {
  const pages = slide.tafsirPages;
  if (pages.length <= 1) return { index: 0, opacity: 1 };
  const total = pages.reduce((s, p) => s + p.length, 0);
  const at = localFrame + (slide.tafsirPageOffset ?? 0);
  const span = slide.tafsirPagesFrames ?? slide.durationInFrames;
  let start = 0;
  for (let i = 0; i < pages.length; i++) {
    const len = Math.round((pages[i]!.length / total) * span);
    const end = i === pages.length - 1 ? span : start + len;
    if (at < end) {
      const fadeIn = i === 0 ? 1 : Math.min(1, (at - start) / PAGE_FADE_FRAMES);
      const fadeOut = i === pages.length - 1 ? 1 : Math.min(1, (end - at) / PAGE_FADE_FRAMES);
      return { index: i, opacity: Math.max(0, Math.min(fadeIn, fadeOut)) };
    }
    start = end;
  }
  return { index: pages.length - 1, opacity: 1 };
}

export type PageSpan = { slides: { slide: Slide; index: number }[]; from: number; duration: number };

/** Mushaf mode keeps one page (or open spread) mounted across its ayat; other modes get one span per slide. */
function pageSpans(slides: Slide[], groupOf: ((s: Slide) => number | undefined) | null): PageSpan[] {
  const spans: PageSpan[] = [];
  slides.forEach((slide, index) => {
    const last = spans[spans.length - 1];
    if (groupOf && last && groupOf(last.slides[0]!.slide) === groupOf(slide)) {
      last.slides.push({ slide, index });
      last.duration += slide.durationInFrames;
    } else {
      spans.push({ slides: [{ slide, index }], from: slide.startFrame, duration: slide.durationInFrames });
    }
  });
  return spans;
}

export type LayoutSpan = {
  span: PageSpan;
  mode: string;
  spread: boolean;
  pages: MushafPage[];
  transition: Transition;
  /** First / last span of the video: no fade before the opening frame or after the closing one. */
  first: boolean;
  last: boolean;
};

export const pageOf = (layout: LayoutSpan, page: number | undefined) =>
  page == null ? undefined : layout.pages.find((p) => p.page === page);

/** The slide spans the composition mounts, with the mode each one is drawn in. */
export function layoutSpans(props: Pick<CompositionProps, "timeline" | "config" | "mushafPages">): LayoutSpan[] {
  const mushaf = isMushafMode(props.config.mode);
  const spread = isMushafSpread(props.config);
  const pages = props.mushafPages ?? [];
  const groupOf = (s: Slide) => (s.ayah.page == null ? undefined : spread ? Math.ceil(s.ayah.page / 2) : s.ayah.page);
  // Outside the Mushaf, ayat of one tafsir passage stay mounted as a single span so the card can run across them.
  const passageOf = (s: Slide) => s.tafsirGroup ?? -(s.startFrame + 1);
  const spans = pageSpans(props.timeline.slides, mushaf ? groupOf : passageOf);
  return spans.map((span, i) => {
    const layout: LayoutSpan = {
      span,
      spread,
      pages,
      mode: props.config.mode,
      transition: props.config.style.transition ?? "fade",
      first: i === 0,
      last: i === spans.length - 1,
    };
    if (mushaf && !pageOf(layout, span.slides[0]!.slide.ayah.page)) layout.mode = props.config.mode === "mushafWords" ? "wordHighlight" : "ayah";
    return layout;
  });
}

/** Everything that decides what a frame of a span looks like. */
export type SlideState = {
  slide: Slide;
  index: number;
  local: number;
  highlightedWordIndex: number;
  tafsirPageIndex: number;
  tafsirOpacity: number;
  /** Opacity of the ayah column while one tafsir passage hands over between its ayat. */
  ayahSwap: number;
  /** Opacity of the whole span: fades in after the previous span and out before the next. */
  enter: number;
  /** Where the span is in its transition: -1 → 0 while it comes in, 0 → 1 while it goes out, 0 in between. */
  shift: number;
  /** Phrases mode: index of the phrase on screen within the slide; 0 otherwise. */
  phraseIndex: number;
};

/** Two slides share a tafsir passage when they carry the same group; the card then holds across them. */
const samePassage = (a: Slide | undefined, b: Slide | undefined) => a?.tafsirGroup != null && a.tafsirGroup === b?.tafsirGroup;

export function slideStateAt(layout: LayoutSpan, frame: number, fps: number): SlideState {
  const { span, mode } = layout;
  let pos = 0;
  while (pos + 1 < span.slides.length && span.slides[pos + 1]!.slide.startFrame <= frame) pos++;
  const { slide, index } = span.slides[pos]!;
  const local = frame - slide.startFrame;
  const grouped = span.slides.length > 1 || isMushafMode(mode);
  const lastInSpan = pos === span.slides.length - 1;
  const highlightedWordIndex = needsWordTimings(mode) ? wordIndexAt(slide, local, fps) : -1;
  const tafsir = tafsirPageAt(slide, local);
  const animate = layout.transition !== "none";
  // The card hands over when one passage ends and the next begins — not at every ayah of a multi-ayah passage.
  const prev = pos > 0 ? span.slides[pos - 1]!.slide : undefined;
  const next = lastInSpan ? undefined : span.slides[pos + 1]!.slide;
  const tafsirSwap = grouped && animate
    ? fadeInOut(local, slide.durationInFrames, pos > 0 && !samePassage(prev, slide), !lastInSpan && !samePassage(slide, next))
    : 1;
  // Outside the Mushaf the ayah column is what hands over between the ayat of one passage; the card stays put.
  const ayahSwap = grouped && animate && !isMushafMode(mode) ? fadeInOut(local, slide.durationInFrames, pos > 0, !lastInSpan) : 1;
  const phrases = mode === "phrases" ? slide.phrases ?? [] : [];
  if (phrases.length) {
    const found = phrases.findIndex((p) => local < p.endFrame);
    const phraseIndex = found === -1 ? phrases.length - 1 : found;
    const phrase = phrases[phraseIndex]!;
    const lastPhrase = phraseIndex === phrases.length - 1;
    const { inT, outT } = edges(
      local - phrase.startFrame,
      phrase.endFrame - phrase.startFrame,
      animate && !(layout.first && pos === 0 && phraseIndex === 0),
      animate && !(layout.last && lastInSpan && lastPhrase),
    );
    return {
      slide,
      index,
      local,
      highlightedWordIndex,
      tafsirPageIndex: tafsir.index,
      tafsirOpacity: tafsir.opacity * tafsirSwap,
      ayahSwap: 1,
      enter: Math.min(inT, outT),
      shift: inT < 1 ? inT - 1 : 1 - outT,
      phraseIndex,
    };
  }
  const { inT, outT } = edges(frame - span.from, span.duration, animate && !layout.first, animate && !layout.last);
  return {
    slide,
    index,
    local,
    highlightedWordIndex,
    tafsirPageIndex: tafsir.index,
    tafsirOpacity: tafsir.opacity * tafsirSwap,
    ayahSwap,
    enter: Math.min(inT, outT),
    shift: inT < 1 ? inT - 1 : 1 - outT,
    phraseIndex: 0,
  };
}

export const BACKGROUND_FADE_FRAMES = 18;
/** A video that repeats blends each copy over the end of the one before, over this many seconds. */
export const LOOP_FADE_SECONDS = 1;
const MIN_BACKGROUND_SECONDS = 2;

export type LoopCopy = { from: number; duration: number; fadeIn: number };

/** Copies of a clip of `length` frames that cover `total` frames, each blending in over the end of the one before. */
export function loopCopies(total: number, length: number, fps: number): LoopCopy[] {
  if (total <= length) return [{ from: 0, duration: total, fadeIn: 0 }];
  const fade = Math.max(0, Math.min(Math.round(LOOP_FADE_SECONDS * fps), Math.floor(length / 3)));
  const step = Math.max(1, length - fade);
  const copies: LoopCopy[] = [];
  for (let from = 0, k = 0; ; from += step, k++) {
    copies.push({ from, duration: Math.min(length, total - from), fadeIn: k === 0 ? 0 : fade });
    if (from + length >= total) return copies;
  }
}

/** Opacity of copy `k` at a frame of the span: it blends in over its `fadeIn` frames. */
export function loopCopyLevel(copies: LoopCopy[], k: number, frame: number): number {
  const copy = copies[k]!;
  return copy.fadeIn ? smooth((frame - copy.from + 1) / (copy.fadeIn + 1)) : 1;
}

/** One background's stretch of the video. Stretches are back to back; `fadeIn` frames blend it over the previous one, which stays drawn for `tail` more frames. */
export type BackgroundSpan = { backgroundIndex: number; from: number; duration: number; fadeIn: number; tail: number };

/** Backgrounds change during the video: a change setting and at least two backgrounds. */
export const isBackgroundSequence = (config: VideoConfig) => Boolean(config.backgroundChange) && config.backgrounds.length > 1;

type Stretch = { backgroundIndex: number; from: number; duration: number };
type Key = [number, number];
/** A background with a `play: ayah` range that holds at least one ayah of the video; `count` is how many it covers. */
type Pin = { backgroundIndex: number; lo: Key; hi: Key; count: number };
type Ctx = {
  fps: number;
  minFrames: number;
  change: BackgroundChange;
  backgrounds: BackgroundSegment[];
  /** Frames where a slide starts and the slide before is not a Basmalah intro: where `by: "ayah"` may change background. */
  boundaries: number[];
};

/** One span per run of slides that share a background. */
function slideSpans(slides: Slide[]): BackgroundSpan[] {
  const spans: BackgroundSpan[] = [];
  for (const s of slides) {
    const last = spans[spans.length - 1];
    if (last && last.backgroundIndex === s.backgroundIndex) last.duration += s.durationInFrames;
    else spans.push({ backgroundIndex: s.backgroundIndex, from: s.startFrame, duration: s.durationInFrames, fadeIn: 0, tail: 0 });
  }
  return spans;
}

const keyOf = (slide: Slide, config: VideoConfig): Key => [slide.ayah.surah ?? config.surah, slide.ayah.number];
const compareKeys = (a: Key, b: Key) => a[0] - b[0] || a[1] - b[1];
const inRange = (key: Key, lo: Key, hi: Key) => compareKeys(key, lo) >= 0 && compareKeys(key, hi) <= 0;
const sameList = (a: number[], b: number[]) => a.length === b.length && a.every((x, k) => x === b[k]);

/** Pins whose range holds an ayah of the video. A pin outside the video is left out and plays in turn like a background without `play`. */
function validPins(slides: Slide[], config: VideoConfig): Pin[] {
  const ayat = slides.filter((s) => !s.ayah.basmalaIntro).map((s) => keyOf(s, config));
  const pins: Pin[] = [];
  config.backgrounds.forEach((bg, backgroundIndex) => {
    const play = bg.play;
    if (play?.kind !== "ayah") return;
    const a: Key = play.from.split(":").map(Number) as Key;
    const b: Key = play.to.split(":").map(Number) as Key;
    const [lo, hi] = compareKeys(a, b) <= 0 ? [a, b] : [b, a];
    const inside = new Set(ayat.filter((k) => inRange(k, lo, hi)).map((k) => k.join(":")));
    if (inside.size) pins.push({ backgroundIndex, lo, hi, count: inside.size });
  });
  return pins;
}

/** The pins each slide plays under: among those covering its ayah, the ones covering the fewest ayat of the video. A Basmalah intro takes the slide after it. */
function pinCandidates(slides: Slide[], config: VideoConfig, pins: Pin[]): number[][] {
  const coveredBy = (slide: Slide): number[] => {
    const key = keyOf(slide, config);
    const hits = pins.filter((p) => inRange(key, p.lo, p.hi));
    const fewest = Math.min(...hits.map((p) => p.count));
    return hits.filter((p) => p.count === fewest).map((p) => p.backgroundIndex);
  };
  const own = slides.map((s) => (s.ayah.basmalaIntro ? [] : coveredBy(s)));
  return slides.map((s, i) => (s.ayah.basmalaIntro ? (own[i + 1] ?? []) : own[i]!));
}

/** Splits [start, end) evenly between the given backgrounds, in order. */
function splitRun(start: number, end: number, backgroundIndexes: number[]): Stretch[] {
  const len = end - start;
  const n = backgroundIndexes.length;
  const at = (k: number) => start + Math.round((len * k) / n);
  return backgroundIndexes
    .map((backgroundIndex, k) => ({ backgroundIndex, from: at(k), duration: at(k + 1) - at(k) }))
    .filter((s) => s.duration > 0);
}

/** Joins stretches of a pinned background that touch. A background playing in turn starts over instead. */
function mergePinned(stretches: Stretch[], pinned: Set<number>): Stretch[] {
  const out: Stretch[] = [];
  for (const s of [...stretches].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1];
    if (last && pinned.has(s.backgroundIndex) && last.backgroundIndex === s.backgroundIndex && last.from + last.duration === s.from) last.duration += s.duration;
    else out.push({ ...s });
  }
  return out;
}

/** Where the pins play: each run of slides sharing a candidate set is split between them. */
function pinnedStretches(slides: Slide[], totalFrames: number, candidates: number[][]): Stretch[] {
  const stretches: Stretch[] = [];
  let i = 0;
  while (i < slides.length) {
    const cands = candidates[i]!;
    let j = i + 1;
    while (cands.length && j < slides.length && sameList(candidates[j]!, cands)) j++;
    if (cands.length) {
      const end = j < slides.length ? slides[j]!.startFrame : totalFrames;
      stretches.push(...splitRun(slides[i]!.startFrame, Math.min(totalFrames, end), cands));
    }
    i = j;
  }
  return mergePinned(stretches, new Set(candidates.flat()));
}

/** Whole frames of a video clip with a known length; undefined for photos and clips of unknown length. */
const knownFrames = (bg: BackgroundSegment, fps: number) => {
  const seconds = usedSeconds(bg.media);
  return bg.type === "video" && seconds ? Math.floor(seconds * fps) : undefined;
};

/** Where the used part of a video starts, in seconds of the file; 0 when the trim is not used. */
export function usedStart(media: { duration?: number; trim?: MediaTrim } | undefined): number {
  if (!media?.trim) return 0;
  const end = Math.min(media.trim.end, media.duration ?? Infinity);
  return longEnoughPart(media.trim.start, end) ? media.trim.start : 0;
}

/** Frames of a background that plays `seconds` in turn; `playOut` runs a known clip to its end instead. */
function timedFrames(bg: BackgroundSegment, seconds: number, playOut: boolean, ctx: Ctx): number {
  const asked = Math.round(seconds * ctx.fps);
  const known = knownFrames(bg, ctx.fps);
  if (known === undefined) return asked;
  const clip = known - BACKGROUND_FADE_FRAMES;
  return Math.max(ctx.minFrames, playOut ? clip : Math.min(asked, clip));
}

/** A `play: seconds` background: its first seconds, or less when its clip is shorter, but at least a second. */
function secondsFrames(bg: BackgroundSegment, seconds: number, ctx: Ctx): number {
  const asked = Math.round(seconds * ctx.fps);
  const known = knownFrames(bg, ctx.fps);
  if (known === undefined) return asked;
  return Math.max(Math.min(asked, ctx.fps), Math.min(asked, known - BACKGROUND_FADE_FRAMES));
}

/** Frames until the first slide start, from `from` on, that comes at least `minFrames` later; to the end of the gap otherwise. */
function ayahFrames(from: number, to: number, ctx: Ctx): number {
  const next = ctx.boundaries.find((b) => b >= from + ctx.minFrames && b < to);
  return (next ?? to) - from;
}

/** Frames a background takes when it starts a gap at `from`; a remainder of the gap shorter than `joinsUnder` joins it. */
function fillLength(bg: BackgroundSegment, from: number, to: number, ctx: Ctx): { duration: number; joinsUnder: number } {
  const play = bg.play;
  if (play?.kind === "seconds") return { duration: secondsFrames(bg, play.seconds, ctx), joinsUnder: ctx.fps };
  const mode = !play || play.kind === "ayah" ? ctx.change.by : play.kind;
  if (mode === "ayah") return { duration: ayahFrames(from, to, ctx), joinsUnder: 0 };
  return { duration: timedFrames(bg, ctx.change.seconds, mode === "end", ctx), joinsUnder: ctx.minFrames };
}

/** Fills [from0, to) with flow backgrounds in turn. The cursor carries on from gap to gap. */
function fillGap(from0: number, to: number, flow: number[], cursor: { next: number }, ctx: Ctx): Stretch[] {
  const out: Stretch[] = [];
  let from = from0;
  while (from < to) {
    const backgroundIndex = flow[cursor.next % flow.length]!;
    cursor.next++;
    const bg = ctx.backgrounds[backgroundIndex]!;
    const rest = to - from;
    const fill = fillLength(bg, from, to, ctx);
    // A short remainder joins this span. When that would run a clip past its known length, the span ends early instead,
    // so the next one is on screen long enough; if both would be too short, the clip repeats.
    const remainder = rest - fill.duration;
    const joins = remainder < fill.joinsUnder && (knownFrames(bg, ctx.fps) ?? Infinity) >= rest;
    const shortened = rest - fill.joinsUnder >= fill.joinsUnder ? rest - fill.joinsUnder : rest;
    const duration = Math.max(1, joins ? rest : remainder > 0 && remainder < fill.joinsUnder ? shortened : Math.min(rest, fill.duration));
    out.push({ backgroundIndex, from, duration });
    from += duration;
  }
  return out;
}

/** The background stretches of a change setting: the pins where their ayat play, and the flow of other backgrounds in the gaps. */
function sequenceStretches(timeline: Pick<Timeline, "slides" | "fps" | "totalFrames">, config: VideoConfig, change: BackgroundChange): Stretch[] {
  const { slides, fps, totalFrames } = timeline;
  const pins = validPins(slides, config);
  const pinned = pinnedStretches(slides, totalFrames, pinCandidates(slides, config, pins));
  const pinnedIndexes = new Set(pins.map((p) => p.backgroundIndex));
  const all = config.backgrounds.map((_, i) => i);
  const flow = pinned.length ? all.filter((i) => !pinnedIndexes.has(i)) : all;
  const ctx: Ctx = {
    fps,
    minFrames: Math.round(MIN_BACKGROUND_SECONDS * fps),
    change,
    backgrounds: config.backgrounds,
    boundaries: slides.filter((s, k) => k > 0 && !slides[k - 1]!.ayah.basmalaIntro).map((s) => s.startFrame),
  };
  const cursor = { next: 0 };
  const out: Stretch[] = [];
  let lead = 0;
  const gap = (from: number, to: number) => {
    if (to <= from) return;
    if (pinned.length && (!flow.length || to - from < ctx.minFrames)) {
      // Held by the pin before it, or by the pin after it when it leads the video.
      if (out.length) out[out.length - 1]!.duration += to - from;
      else lead += to - from;
      return;
    }
    const only = flow.length === 1 ? config.backgrounds[flow[0]!]! : undefined;
    if (pinned.length && only && only.play?.kind !== "seconds") {
      out.push({ backgroundIndex: flow[0]!, from, duration: to - from });
      return;
    }
    out.push(...fillGap(from, to, flow, cursor, ctx));
  };
  let at = 0;
  for (const p of pinned) {
    gap(at, p.from);
    out.push({ ...p, from: p.from - lead, duration: p.duration + lead });
    lead = 0;
    at = p.from + p.duration;
  }
  gap(at, totalFrames);
  return mergePinned(out, pinnedIndexes);
}

const loopFade = (span: Stretch, fps: number) => Math.min(Math.round(LOOP_FADE_SECONDS * fps), Math.floor(span.duration / 2));

/** Background stretches of the video, covering [0, totalFrames). Without a sequence, one per run of slides sharing a background. */
export function backgroundSpans({ timeline, config }: Pick<CompositionProps, "timeline" | "config">): BackgroundSpan[] {
  const change = config.backgroundChange;
  if (!change || config.backgrounds.length < 2) return slideSpans(timeline.slides);
  const stretches = sequenceStretches(timeline, config, change);
  const spans: BackgroundSpan[] = stretches.map((span, i) => {
    const prev = stretches[i - 1];
    const bg = config.backgrounds[span.backgroundIndex];
    const known = bg ? knownFrames(bg, timeline.fps) : undefined;
    // A clip starting over blends in longer, unless its previous stretch plus the blend would run past the clip.
    const restart = prev?.backgroundIndex === span.backgroundIndex && bg?.type === "video" && (known === undefined || prev.duration + loopFade(span, timeline.fps) <= known);
    const fadeIn = i === 0 ? 0 : restart ? loopFade(span, timeline.fps) : Math.min(BACKGROUND_FADE_FRAMES, Math.floor(span.duration / 2));
    return { ...span, fadeIn, tail: 0 };
  });
  spans.forEach((span, i) => {
    span.tail = spans[i + 1]?.fadeIn ?? 0;
  });
  return spans;
}

/** The span on screen at `frame`; past the end, the last span. */
export function backgroundAt(spans: BackgroundSpan[], frame: number): BackgroundSpan | undefined {
  return spans.find((s) => frame >= s.from && frame < s.from + s.duration) ?? spans[spans.length - 1];
}

/** How far a span has faded in at `frame`, from 0 to 1. */
export const backgroundOpacity = (span: BackgroundSpan, frame: number) => (span.fadeIn ? smooth(ramp(frame - span.from, span.fadeIn)) : 1);

/** The frame to land on for a slide: its rest frame, or the end of the background fade it falls in. */
export function settledFrame(props: Pick<CompositionProps, "timeline" | "config">, slide: Slide): number {
  const rest = restFrame(slide);
  const span = backgroundAt(backgroundSpans(props), rest);
  if (!span || rest >= span.from + span.fadeIn) return rest;
  return Math.min(span.from + span.fadeIn, slide.startFrame + slide.durationInFrames - 1);
}

/** One stretch of recitation audio: `src` played from `trimBeforeMs` for `durationInFrames`, starting at `fromFrame`. */
export type AudioClip = {
  src: string;
  fromFrame: number;
  durationInFrames: number;
  trimBeforeMs: number;
  /** Audio available in `src` from `trimBeforeMs` on. */
  audioSeconds: number;
};

/** A slide held longer than its recitation (hold override, reading time) leaves the rest of the run unplayed. */
const HOLD_TOLERANCE_SECONDS = 0.05;
const CONTIGUOUS_MS = 5;

/**
 * Playback clips for the recitation. Back-to-back ayat cut from one surah recording play as a single clip,
 * so the room tone never breaks between them; a held slide ends its clip where its audio ends. A sound-only
 * Basmalah plays while its ayah is on screen, and that ayah's clip waits for it to finish.
 */
export function audioClips(timeline: Pick<Timeline, "slides" | "fps">): AudioClip[] {
  const { fps } = timeline;
  const clips: AudioClip[] = [];
  let open: { clip: AudioClip; endMs: number } | null = null;
  timeline.slides.forEach((s) => {
    const { run, audioUrl, audioSeconds, basmalaLead } = s.ayah;
    // A Basmalah lead plays while this ayah is already on screen; its own recitation starts after it.
    const leadFrames = basmalaLead?.seconds ? Math.max(1, Math.round(basmalaLead.seconds * fps)) : 0;
    if (basmalaLead?.audioUrl) {
      clips.push({ src: basmalaLead.audioUrl, fromFrame: s.startFrame, durationInFrames: leadFrames, trimBeforeMs: 0, audioSeconds: basmalaLead.seconds });
    }
    if (leadFrames) open = null;
    const at = s.startFrame + leadFrames;
    if (!audioUrl) {
      open = null;
      return;
    }
    if (!run) {
      clips.push({ src: audioUrl, fromFrame: at, durationInFrames: s.durationInFrames, trimBeforeMs: 0, audioSeconds });
      open = null;
      return;
    }
    const held = s.durationInSeconds > audioSeconds + HOLD_TOLERANCE_SECONDS;
    const end = held ? Math.min(at + s.durationInFrames, at + Math.max(1, Math.round(audioSeconds * fps))) : at + s.durationInFrames;
    if (open && open.clip.src === run.url && Math.abs(open.endMs - run.offsetMs) < CONTIGUOUS_MS) {
      open.clip.durationInFrames = end - open.clip.fromFrame;
      open.clip.audioSeconds += audioSeconds;
    } else {
      const clip = { src: run.url, fromFrame: at, durationInFrames: end - at, trimBeforeMs: run.offsetMs, audioSeconds };
      clips.push(clip);
      open = { clip, endMs: run.offsetMs };
    }
    open.endMs = run.offsetMs + audioSeconds * 1000;
    if (held) open = null;
  });
  return clips;
}

/**
 * One key per frame; frames with equal keys render identical pixels, so a render only needs one of them.
 * Returns null when something moves every frame (video backgrounds).
 */
export function frameKeys(props: CompositionProps): string[] | null {
  if (props.config.backgrounds.some((b) => b.type === "video")) return null;
  const { fps, totalFrames } = props.timeline;
  const sequence = isBackgroundSequence(props.config);
  const spans = sequence ? backgroundSpans(props) : [];
  const keys = Array.from({ length: totalFrames }, () => "-");
  layoutSpans(props).forEach((layout, si) => {
    const end = Math.min(totalFrames, layout.span.from + layout.span.duration);
    for (let f = layout.span.from; f < end; f++) {
      const s = slideStateAt(layout, f, fps);
      const follow =
        props.config.style.mushafView === "follow"
          ? `|${(s.local / Math.max(1, s.slide.durationInFrames)).toFixed(3)}`
          : "";
      const background = sequence ? backgroundAt(spans, f) : undefined;
      const fade = background ? `|b${spans.indexOf(background)}:${backgroundOpacity(background, f).toFixed(4)}` : "";
      keys[f] = `${si}|${s.index}|${s.highlightedWordIndex}|${s.tafsirPageIndex}|${s.tafsirOpacity.toFixed(4)}|${s.ayahSwap.toFixed(4)}|${s.enter.toFixed(4)}|${s.shift.toFixed(4)}|${s.phraseIndex}${follow}${fade}`;
    }
  });
  return keys;
}
