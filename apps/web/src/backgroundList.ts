import { usedSeconds, type BackgroundPlay, type BackgroundSegment, type MediaRef, type MediaTrim, type VideoConfig } from "@autoayah/core";
import type { MediaResult } from "./api";

/** A photo and a video can share a provider id, so the type is part of an item's identity. */
export type MediaIdentity = { type: string; provider: string; id: string };

/** The fields a video config stores for a chosen background. */
export function mediaRefFrom(m: MediaResult): MediaRef {
  const ref: MediaRef = {
    provider: m.provider,
    id: m.id,
    url: m.url,
    previewUrl: m.previewUrl,
    attribution: m.attribution,
    photographer: m.photographer,
    photographerUrl: m.photographerUrl,
    downloadLocation: m.downloadLocation,
    duration: m.duration,
  };
  if (m.trim) ref.trim = m.trim;
  return ref;
}

export const segmentIdentity = (b: BackgroundSegment): MediaIdentity | undefined =>
  b.media ? { type: b.type, provider: b.media.provider, id: b.media.id } : undefined;

export const sameMedia = (a?: MediaIdentity, b?: MediaIdentity) => !!a && !!b && a.type === b.type && a.provider === b.provider && a.id === b.id;

/** Whether a background list already holds this item. */
export const isInList = (list: BackgroundSegment[], m: MediaIdentity) => list.some((b) => sameMedia(segmentIdentity(b), m));

export const sameTrim = (a?: MediaTrim, b?: MediaTrim) => a === b || (!!a && !!b && a.start === b.start && a.end === b.end);

export const isMediaBackground = (b: BackgroundSegment) => b.type === "image" || b.type === "video";

export function segmentFrom(config: VideoConfig, m: MediaResult): BackgroundSegment {
  return { type: m.type, fromAyah: config.from, toAyah: config.to, media: mediaRefFrom(m) };
}

/** 0-based positions of every copy of an item in the list. */
export const positionsOf = (list: BackgroundSegment[], m: MediaIdentity): number[] =>
  list.flatMap((b, i) => (sameMedia(segmentIdentity(b), m) ? [i] : []));

/** One background, or in several mode the media list: a tap adds the item, or removes its last copy when it is already in. */
export function pickBackground(config: VideoConfig, m: MediaResult): Partial<VideoConfig> {
  if (!config.backgroundChange) return { backgrounds: [segmentFrom(config, m)] };
  const hits = positionsOf(config.backgrounds, m);
  if (hits.length) {
    const last = hits[hits.length - 1];
    return { backgrounds: config.backgrounds.filter((_, i) => i !== last) };
  }
  return { backgrounds: [...config.backgrounds.filter(isMediaBackground), segmentFrom(config, m)] };
}

/** Adds another copy of an item at the end of the media list. */
export function appendBackground(config: VideoConfig, m: MediaResult): Partial<VideoConfig> {
  return { backgrounds: [...config.backgrounds.filter(isMediaBackground), segmentFrom(config, m)] };
}

/** Uploads: in several mode every new item is appended; otherwise only the last one is used. */
export function addBackgrounds(config: VideoConfig, items: MediaResult[]): Partial<VideoConfig> {
  if (items.length === 0) return {};
  if (!config.backgroundChange) return { backgrounds: [segmentFrom(config, items[items.length - 1]!)] };
  const list = config.backgrounds.filter(isMediaBackground);
  for (const m of items) {
    if (!isInList(list, m)) list.push(segmentFrom(config, m));
  }
  return { backgrounds: list };
}

/** A move past either end leaves the order as it is. */
export function moveBackground(config: VideoConfig, index: number, delta: number): Partial<VideoConfig> {
  const to = index + delta;
  const n = config.backgrounds.length;
  if (index < 0 || index >= n || to < 0 || to >= n) return { backgrounds: config.backgrounds };
  const list = [...config.backgrounds];
  const [moved] = list.splice(index, 1);
  list.splice(to, 0, moved!);
  return { backgrounds: list };
}

/** Inserts a copy right after the item; an index out of range leaves the list as it is. */
export function duplicateBackground(config: VideoConfig, index: number): Partial<VideoConfig> {
  const list = config.backgrounds;
  const item = list[index];
  if (!item) return { backgrounds: list };
  return { backgrounds: [...list.slice(0, index + 1), { ...item }, ...list.slice(index + 1)] };
}

/** React keys that stay unique when an item appears more than once: identity plus its occurrence number. */
export function rowKeys(list: BackgroundSegment[]): string[] {
  const seen = new Map<string, number>();
  return list.map((b) => {
    const id = segmentIdentity(b);
    const base = id ? `${id.type}-${id.provider}-${id.id}` : b.type;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}-${n}`;
  });
}

/** Sets or removes (undefined) the part of the video used by one background. */
export function setTrim(config: VideoConfig, index: number, trim: MediaTrim | undefined, duration?: number): Partial<VideoConfig> {
  return {
    backgrounds: config.backgrounds.map((b, i) => {
      if (i !== index || !b.media) return b;
      const media = { ...b.media };
      if (duration && !media.duration) media.duration = duration;
      if (trim) media.trim = trim;
      else delete media.trim;
      return { ...b, media };
    }),
  };
}

export function removeBackground(config: VideoConfig, index: number): Partial<VideoConfig> {
  return { backgrounds: config.backgrounds.filter((_, i) => i !== index) };
}

/** Puts a background back at an index (clamped to the list). Without several mode it takes the place of the one there. */
export function insertBackground(config: VideoConfig, index: number, segment: BackgroundSegment): Partial<VideoConfig> {
  if (!config.backgroundChange) return { backgrounds: [withoutPlay(segment)] };
  const list = [...config.backgrounds];
  list.splice(Math.max(0, Math.min(index, list.length)), 0, segment);
  return { backgrounds: list };
}

export function setSeveral(config: VideoConfig, on: boolean): Partial<VideoConfig> {
  if (on) return { backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: config.backgrounds.filter(isMediaBackground) };
  return { backgroundChange: undefined, backgrounds: config.backgrounds.slice(0, 1).map(withoutPlay) };
}

const withoutPlay = (b: BackgroundSegment): BackgroundSegment => {
  const next = { ...b };
  delete next.play;
  return next;
};

/** Sets when one background plays; undefined puts it back in turn. */
export function setPlay(config: VideoConfig, index: number, play: BackgroundPlay | undefined): Partial<VideoConfig> {
  return {
    backgrounds: config.backgrounds.map((b, i) => {
      if (i !== index) return b;
      const next = { ...b };
      if (play) next.play = play;
      else delete next.play;
      return next;
    }),
  };
}

/** A clip asked to play whole whose first showing ends before it does. */
export function isCutShort(b: BackgroundSegment, times: { start: number; end: number }[]): boolean {
  const length = usedSeconds(b.media);
  const first = times[0];
  return b.play?.kind === "end" && b.type === "video" && !!length && !!first && first.end - first.start < length - 1;
}

/** When a background is on screen, in seconds: its spans, with neighbouring stretches merged. */
export function playTimes(spans: { backgroundIndex: number; from: number; duration: number }[], index: number, fps: number): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (const s of spans) {
    if (s.backgroundIndex !== index || s.duration <= 0) continue;
    const start = s.from / fps;
    const end = (s.from + s.duration) / fps;
    const last = out[out.length - 1];
    if (last && start <= last.end + 1e-6) last.end = Math.max(last.end, end);
    else out.push({ start, end });
  }
  return out;
}

const tenths = (n: number) => Math.round(n * 10) / 10;

/** Keeps a part inside the clip, in tenths of a second, and at least one second long. */
export function clampTrim(trim: MediaTrim, duration: number): MediaTrim {
  const end = Math.min(Math.max(duration, 1), Math.max(1, tenths(trim.end)));
  const start = Math.max(0, Math.min(tenths(trim.start), end - 1));
  return { start, end };
}

/** A part that covers the whole clip is no part: undefined. */
export function trimOrWhole(trim: MediaTrim | undefined, duration: number): MediaTrim | undefined {
  if (!trim) return undefined;
  const t = clampTrim(trim, duration);
  return t.start <= 0.05 && t.end >= duration - 0.05 ? undefined : t;
}

/** The step the part handles move by, in seconds. */
export const TRIM_STEP = 0.1;

/** A range input cannot land on an exact clip end, so a value within half a step of the last grid step is the end. */
export function snapToEnd(v: number, duration: number): number {
  const last = Math.floor(duration / TRIM_STEP + 1e-6) * TRIM_STEP;
  return v > last - TRIM_STEP / 2 ? duration : v;
}

/** A value within half a step of zero is the start. */
export const snapToStart = (v: number): number => (v < TRIM_STEP / 2 ? 0 : v);

/** The first n seconds of a clip, or undefined when that is the whole clip. */
export const firstSeconds = (n: number, duration: number): MediaTrim | undefined => trimOrWhole({ start: 0, end: n }, duration);

/** A time with tenths where it is not a whole second: "0:06.5". */
export function tenthsText(sec: number, lang: string): string {
  const n = Math.round(sec * 10);
  const tenth = n % 10;
  const clock = clockText(Math.floor(n / 10), lang);
  return tenth ? `${clock}${lang === "ar" ? "٫" : "."}${lang === "ar" ? tenth.toLocaleString("ar-EG") : tenth}` : clock;
}

/** The ends of a part, with tenths: "0:06.5–0:09". */
export function trimText(trim: MediaTrim, lang: string): string {
  return `${tenthsText(trim.start, lang)}–${tenthsText(trim.end, lang)}`;
}

/** A clock time such as 1:05, with Arabic digits for ar. */
export function clockText(sec: number, lang: string): string {
  const s = Math.round(sec);
  const d = (n: number, pad: number) => (lang === "ar" ? n.toLocaleString("ar-EG", { minimumIntegerDigits: pad, useGrouping: false }) : String(n).padStart(pad, "0"));
  return `${d(Math.floor(s / 60), 1)}:${d(s % 60, 2)}`;
}
