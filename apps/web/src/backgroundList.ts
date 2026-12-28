import type { BackgroundSegment, MediaRef, VideoConfig } from "@autoayah/core";
import type { MediaResult } from "./api";

/** A photo and a video can share a provider id, so the type is part of an item's identity. */
export type MediaIdentity = { type: string; provider: string; id: string };

/** The fields a video config stores for a chosen background. */
export function mediaRefFrom(m: MediaResult): MediaRef {
  return {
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
}

export const segmentIdentity = (b: BackgroundSegment): MediaIdentity | undefined =>
  b.media ? { type: b.type, provider: b.media.provider, id: b.media.id } : undefined;

export const sameMedia = (a?: MediaIdentity, b?: MediaIdentity) => !!a && !!b && a.type === b.type && a.provider === b.provider && a.id === b.id;

/** Whether a background list already holds this item. */
export const isInList = (list: BackgroundSegment[], m: MediaIdentity) => list.some((b) => sameMedia(segmentIdentity(b), m));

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

export function removeBackground(config: VideoConfig, index: number): Partial<VideoConfig> {
  return { backgrounds: config.backgrounds.filter((_, i) => i !== index) };
}

export function setSeveral(config: VideoConfig, on: boolean): Partial<VideoConfig> {
  if (on) return { backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: config.backgrounds.filter(isMediaBackground) };
  return { backgroundChange: undefined, backgrounds: config.backgrounds.slice(0, 1) };
}
