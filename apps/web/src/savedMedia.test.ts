import { describe, expect, it } from "vitest";
import type { MediaResult } from "./api";
import { RECENT_LIMIT, USED_LIMIT, favouriteRow, overflowIds, savedView, usedRow, type SavedRow } from "./savedMedia";

const video = (id: string, extra: Partial<MediaResult> = {}): MediaResult => ({
  type: "video",
  provider: "pexels",
  id,
  url: `https://x/${id}.mp4`,
  duration: 20,
  checked: true,
  ...extra,
});

describe("usedRow", () => {
  it("stores a pick without its trim", () => {
    const row = usedRow(undefined, video("1", { trim: { start: 3, end: 13 } }), 100);
    expect(row.item.trim).toBeUndefined();
    expect(row.item.checked).toBeUndefined();
    expect(row.usedAt).toBe(100);
    expect(row.favourite).toBe(false);
    expect(row.id).toBe("pexels:video:1");
  });

  it("keeps the stored trim of a favourite", () => {
    const fav: SavedRow = favouriteRow(undefined, video("1", { trim: { start: 0, end: 10 } }), true, 50)!;
    const row = usedRow(fav, video("1", { trim: { start: 5, end: 9 } }), 100);
    expect(row.favourite).toBe(true);
    expect(row.item.trim).toEqual({ start: 0, end: 10 });
    expect(row.favouritedAt).toBe(50);
  });
});

describe("storedItem previews", () => {
  it("drops a server preview that the server may clear, and keeps other previews", () => {
    const row = usedRow(undefined, video("1", { previewUrl: "/media/previews/1.jpg" }), 1);
    expect(row.item.previewUrl).toBeUndefined();
    const kept = usedRow(undefined, video("2", { previewUrl: "https://cdn/2.jpg" }), 1);
    expect(kept.item.previewUrl).toBe("https://cdn/2.jpg");
  });
});

describe("favouriteRow", () => {
  it("stores a favourite with its trim", () => {
    const row = favouriteRow(undefined, video("1", { trim: { start: 0, end: 10 } }), true, 7);
    expect(row?.favourite).toBe(true);
    expect(row?.item.trim).toEqual({ start: 0, end: 10 });
    expect(row?.usedAt).toBeUndefined();
  });

  it("removes a favourite that was never used", () => {
    const fav = favouriteRow(undefined, video("1"), true, 7);
    expect(favouriteRow(fav, video("1"), false, 8)).toBeUndefined();
  });

  it("keeps a used item when unfavourited and drops its trim", () => {
    const fav = favouriteRow(usedRow(undefined, video("1"), 10), video("1", { trim: { start: 0, end: 4 } }), true, 20);
    const row = favouriteRow(fav, video("1"), false, 30);
    expect(row?.favourite).toBe(false);
    expect(row?.usedAt).toBe(10);
    expect(row?.item.trim).toBeUndefined();
  });

  it("removes nothing when there is no row", () => {
    expect(favouriteRow(undefined, video("1"), false, 1)).toBeUndefined();
  });
});

describe("savedView", () => {
  const rows = (): SavedRow[] => [
    usedRow(undefined, video("a"), 1),
    usedRow(undefined, video("b"), 3),
    favouriteRow(undefined, video("c"), true, 2)!,
    favouriteRow(undefined, video("d"), true, 5)!,
    usedRow(undefined, { ...video("img"), type: "image" }, 9),
  ];

  it("lists favourites newest first and recent picks newest first, one kind only", () => {
    const view = savedView(rows(), "video");
    expect(view.favourites.map((m) => m.id)).toEqual(["d", "c"]);
    expect(view.recent.map((m) => m.id)).toEqual(["b", "a"]);
    expect(view.favourites[0]?.favourite).toBe(true);
    expect(view.recent[0]?.favourite).toBe(false);
  });

  it("returns at most the recent limit", () => {
    const many = Array.from({ length: RECENT_LIMIT + 5 }, (_, i) => usedRow(undefined, video(`v${i}`), i));
    expect(savedView(many, "video").recent).toHaveLength(RECENT_LIMIT);
  });
});

describe("overflowIds", () => {
  it("drops only the used, unfavourited rows beyond the limit", () => {
    const used = Array.from({ length: USED_LIMIT + 2 }, (_, i) => usedRow(undefined, video(`v${i}`), i));
    const fav = favouriteRow(undefined, video("keep"), true, 0)!;
    const ids = overflowIds([...used, fav]);
    expect(ids).toEqual(["pexels:video:v1", "pexels:video:v0"]);
  });
});
