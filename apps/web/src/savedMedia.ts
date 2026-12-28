import { api, type MediaResult, type SavedMedia } from "./api";
import { browserStore } from "./browserStore";

export type SavedView = { favourites: SavedMedia[]; recent: SavedMedia[] };
export type SavedRow = {
  id: string;
  kind: "image" | "video";
  favourite: boolean;
  usedAt?: number;
  favouritedAt?: number;
  item: MediaResult;
};

/** Newest first. */
export const RECENT_LIMIT = 24;
/** Used items beyond the newest this many are dropped per kind; favourites are never dropped. */
export const USED_LIMIT = 60;

/** A photo and a video can share a provider id, so the type is part of the identity. */
export const savedId = (m: { provider: string; type: string; id: string }) => `${m.provider}:${m.type}:${m.id}`;

/** The item as stored: no bookkeeping keys, no trim, and no server preview the server may have cleared. */
const storedItem = (m: MediaResult): MediaResult => {
  const { checked: _checked, favourite: _favourite, trim: _trim, ...rest } = m as MediaResult & { favourite?: boolean };
  if (rest.previewUrl?.startsWith("/media/previews/")) delete rest.previewUrl;
  return rest;
};

/** A pick. A favourite keeps its stored trim; anything else is stored without one. */
export function usedRow(existing: SavedRow | undefined, m: MediaResult, now: number): SavedRow {
  const favourite = existing?.favourite ?? false;
  const trim = favourite ? existing?.item.trim : undefined;
  return {
    id: savedId(m),
    kind: m.type,
    favourite,
    usedAt: now,
    favouritedAt: existing?.favouritedAt,
    item: trim ? { ...storedItem(m), trim } : storedItem(m),
  };
}

/** Marks or unmarks an item. Undefined when no row is needed any more: an unmarked item that was never used. */
export function favouriteRow(existing: SavedRow | undefined, m: MediaResult, on: boolean, now: number): SavedRow | undefined {
  if (on) {
    return {
      id: savedId(m),
      kind: m.type,
      favourite: true,
      usedAt: existing?.usedAt,
      favouritedAt: existing?.favouritedAt ?? now,
      item: m.trim ? { ...storedItem(m), trim: m.trim } : storedItem(m),
    };
  }
  if (existing?.usedAt === undefined) return undefined;
  return { ...existing, favourite: false, favouritedAt: undefined, item: storedItem(existing.item) };
}

/** Favourites newest first, then recent picks newest first, for one kind. */
export function savedView(rows: SavedRow[], kind: string): SavedView {
  const mine = rows.filter((r) => r.kind === kind);
  const view = (r: SavedRow): SavedMedia => ({ ...r.item, favourite: r.favourite });
  const favourites = mine
    .filter((r) => r.favourite)
    .sort((a, b) => (b.favouritedAt ?? 0) - (a.favouritedAt ?? 0))
    .map(view);
  const recent = mine
    .filter((r) => r.usedAt !== undefined)
    .sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))
    .slice(0, RECENT_LIMIT)
    .map(view);
  return { favourites, recent };
}

/** Ids of the used, unfavourited rows beyond the newest USED_LIMIT. */
export function overflowIds(rows: SavedRow[]): string[] {
  return rows
    .filter((r) => !r.favourite && r.usedAt !== undefined)
    .sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))
    .slice(USED_LIMIT)
    .map((r) => r.id);
}

export function loadSaved(kind: "image" | "video", storageMode?: string): Promise<SavedView> {
  return storageMode === "browser" ? browserStore.listSavedMedia(kind) : api.savedMedia(kind);
}

export async function markUsed(m: MediaResult, storageMode?: string): Promise<void> {
  if (storageMode === "browser") return browserStore.markMediaUsed(m);
  await api.markMediaUsed({ type: m.type, media: m });
}

export async function setFavourite(m: MediaResult, on: boolean, storageMode?: string): Promise<void> {
  if (storageMode === "browser") return browserStore.favouriteMedia(m, on);
  await api.favouriteMedia({ type: m.type, media: m, on });
}
