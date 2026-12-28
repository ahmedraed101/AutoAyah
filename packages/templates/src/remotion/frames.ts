import { isMushafMode, isMushafSpread, needsWordTimings, type Slide, type Timeline, type Transition, type VideoConfig } from "@autoayah/core";
import type { CompositionProps } from "../types";

export const PAGE_FADE_FRAMES = 8;
/** Each slide fades out and the next fades in over this many frames; the fade-out sits in the reciter's pause after the last word. */
export const SLIDE_FADE_FRAMES = 10;

/** First frame where a slide is fully faded in: where to land when jumping to an ayah. */
export const restFrame = (slide: { startFrame: number; durationInFrames: number }) =>
  Math.min(slide.startFrame + Math.max(PAGE_FADE_FRAMES, SLIDE_FADE_FRAMES), slide.startFrame + slide.durationInFrames - 1);

type MushafPage = NonNullable<CompositionProps["mushafPages"]>[number];

const ramp = (local: number, frames: number) => (frames ? Math.min(1, Math.max(0, local / frames)) : 1);
const smooth = (t: number) => t * t * (3 - 2 * t);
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
const MIN_BACKGROUND_SECONDS = 2;

/** One background's stretch of the video. Stretches are back to back; `fadeIn` frames blend it over the previous one, which stays drawn for `tail` more frames. */
export type BackgroundSpan = { backgroundIndex: number; from: number; duration: number; fadeIn: number; tail: number };

/** Backgrounds change during the video: a change setting and at least two backgrounds. */
export const isBackgroundSequence = (config: VideoConfig) => Boolean(config.backgroundChange) && config.backgrounds.length > 1;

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

/** Each background plays for `seconds`, or for as long as a video clip runs before it would loop; with `playOut`, every clip runs to its end. */
function timedSpans(timeline: Pick<Timeline, "fps" | "totalFrames">, config: VideoConfig, seconds: number, playOut: boolean): Omit<BackgroundSpan, "fadeIn" | "tail">[] {
  const { fps, totalFrames } = timeline;
  const minFrames = Math.round(MIN_BACKGROUND_SECONDS * fps);
  const spans: Omit<BackgroundSpan, "fadeIn" | "tail">[] = [];
  let from = 0;
  for (let i = 0; from < totalFrames; i++) {
    const backgroundIndex = i % config.backgrounds.length;
    const media = config.backgrounds[backgroundIndex]!;
    let duration = Math.round(seconds * fps);
    if (media.type === "video" && media.media?.duration) {
      const clip = Math.floor(media.media.duration * fps) - BACKGROUND_FADE_FRAMES;
      duration = Math.max(minFrames, playOut ? clip : Math.min(duration, clip));
    }
    // A short remainder joins this span unless that would run a video past its known length.
    const rest = totalFrames - from;
    const fitsClip = media.type !== "video" || !media.media?.duration || rest <= Math.floor(media.media.duration * fps);
    if (totalFrames - (from + duration) < minFrames && fitsClip) duration = rest;
    spans.push({ backgroundIndex, from, duration });
    from += duration;
  }
  return spans;
}

/** A new background starts at a slide's start once the current one has run long enough; the Basmalah intro shares the first ayah's background. */
function ayahSpans(timeline: Pick<Timeline, "slides" | "fps" | "totalFrames">, config: VideoConfig): Omit<BackgroundSpan, "fadeIn" | "tail">[] {
  const { slides, fps, totalFrames } = timeline;
  const minFrames = Math.round(MIN_BACKGROUND_SECONDS * fps);
  const starts: { backgroundIndex: number; from: number }[] = [{ backgroundIndex: 0, from: 0 }];
  slides.slice(1).forEach((slide, k) => {
    const current = starts[starts.length - 1]!;
    if (slides[k]!.ayah.basmalaIntro || slide.startFrame - current.from < minFrames) return;
    starts.push({ backgroundIndex: (current.backgroundIndex + 1) % config.backgrounds.length, from: slide.startFrame });
  });
  return starts.map((start, i) => ({
    ...start,
    duration: (starts[i + 1]?.from ?? totalFrames) - start.from,
  }));
}

/** Background stretches of the video, covering [0, totalFrames). Without a sequence, one per run of slides sharing a background. */
export function backgroundSpans({ timeline, config }: Pick<CompositionProps, "timeline" | "config">): BackgroundSpan[] {
  const change = config.backgroundChange;
  if (!change || config.backgrounds.length < 2) return slideSpans(timeline.slides);
  const raw = change.by === "ayah" ? ayahSpans(timeline, config) : timedSpans(timeline, config, change.seconds, change.by === "end");
  const spans: BackgroundSpan[] = raw.map((span, i) => ({
    ...span,
    fadeIn: i === 0 ? 0 : Math.min(BACKGROUND_FADE_FRAMES, Math.floor(span.duration / 2)),
    tail: 0,
  }));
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
