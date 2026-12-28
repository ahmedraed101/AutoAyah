import { afterAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { VideoConfigSchema, type MediaRef, type VideoConfig } from "@autoayah/core";
import { createFsCache } from "@autoayah/data";
import { Db } from "./db/index.js";
import { MediaLibrary, previewKey } from "./media-library.js";

const dirs: string[] = [];
const dbs: Db[] = [];

afterAll(() => {
  for (const db of dbs) db.raw.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), "aa-saved-test-"));
  dirs.push(dir);
  const db = new Db(path.join(dir, "test.db"));
  dbs.push(db);
  const uploads = path.join(dir, "uploads");
  mkdirSync(uploads, { recursive: true });
  const cache = createFsCache(path.join(dir, "data"));
  return { db, cache, uploads, library: new MediaLibrary(db, cache, uploads) };
}

type Seg = { type: "image" | "video"; media: MediaRef };
const savedCount = (db: Db) => db.listSavedMedia("image").length + db.listSavedMedia("video").length;

const photo = (id: string, extra: Partial<MediaRef> = {}): Seg => ({
  type: "image",
  media: { provider: "pexels", id, url: `https://images.pexels.com/${id}.jpg`, previewUrl: `https://images.pexels.com/${id}-s.jpg`, ...extra },
});

const clip = (id: string, trim?: { start: number; end: number }): Seg => ({
  type: "video",
  media: { provider: "pexels", id, url: `https://videos.pexels.com/${id}.mp4`, ...(trim ? { trim } : {}) },
});

const configOf = (...ids: string[]): VideoConfig =>
  VideoConfigSchema.parse({
    surah: 1,
    from: 1,
    to: 3,
    reciter: "Alafasy_128kbps",
    backgrounds: ids.map((id) => ({ type: "image", fromAyah: 1, toAyah: 3, media: photo(id).media })),
  });

describe("saved media", () => {
  it("lists recently used backgrounds newest first, a repeat moves them to the top", async () => {
    const { library } = setup();
    for (const id of ["a", "b", "c"]) library.markUsed(photo(id));
    library.markUsed(photo("a"));
    const { recent } = await library.saved("image");
    expect(recent.map((i) => i.id)).toEqual(["a", "c", "b"]);
  });

  it("keeps the trim of a favourite, but not of a merely used background", async () => {
    const { library } = setup();
    library.setFavourite(clip("v1", { start: 0, end: 10 }), true);
    library.markUsed(clip("v1"));
    library.markUsed(clip("v2", { start: 2, end: 9 }));
    const { favourites, recent } = await library.saved("video");
    expect(favourites.map((i) => i.id)).toEqual(["v1"]);
    expect(favourites[0]!.trim).toEqual({ start: 0, end: 10 });
    expect(recent.find((i) => i.id === "v1")!.trim).toEqual({ start: 0, end: 10 });
    expect(recent.find((i) => i.id === "v2")!.trim).toBeUndefined();
  });

  it("removes an unused background when it is unfavourited, but keeps a used one", async () => {
    const { library, db } = setup();
    library.setFavourite(photo("x"), true);
    library.setFavourite(photo("x"), false);
    expect(await library.saved("image")).toEqual({ favourites: [], recent: [] });

    library.markUsed(photo("y"));
    library.setFavourite(photo("y"), true);
    library.setFavourite(photo("y"), false);
    const { favourites, recent } = await library.saved("image");
    expect(favourites).toEqual([]);
    expect(recent.map((i) => [i.id, i.favourite])).toEqual([["y", false]]);
    expect(savedCount(db)).toBe(1);
  });

  it("leaves out an upload whose file is gone", async () => {
    const { library, uploads } = setup();
    const upload = (name: string): Seg => ({
      type: "image",
      media: { provider: "upload", id: name, url: `/uploads/${name}`, attribution: "User upload" },
    });
    library.markUsed(upload("gone.jpg"));
    writeFileSync(path.join(uploads, "here.jpg"), "picture");
    library.markUsed(upload("here.jpg"));
    const { recent } = await library.saved("image");
    expect(recent.map((i) => i.id)).toEqual(["here.jpg"]);
  });

  it("uses the library's remote preview unless the cached preview exists", async () => {
    const { library, db, cache } = setup();
    const id = "pexels:image:p1";
    db.insertLibraryMedia({
      id,
      kind: "image",
      item_json: JSON.stringify({ provider: "pexels", type: "image", id: "p1", url: "https://images.pexels.com/p1.jpg", previewUrl: "https://images.pexels.com/p1-s.jpg" }),
      preview_file: null,
      checked: 1,
      created_at: new Date().toISOString(),
    });
    library.markUsed(photo("p1", { previewUrl: "/media/previews/abc" }));
    expect((await library.saved("image")).recent[0]!.previewUrl).toBe("https://images.pexels.com/p1-s.jpg");

    const hash = createHash("sha1").update(id).digest("hex").slice(0, 20);
    await cache.writeFile(previewKey(hash), "background", "pexels", Buffer.from("preview"), true, { contentType: "image/jpeg" });
    expect((await library.saved("image")).recent[0]!.previewUrl).toBe(`/media/previews/${hash}`);
  });

  it("drops the oldest unfavourited backgrounds past 60 and never a favourite", async () => {
    const { library, db } = setup();
    library.setFavourite(photo("fav"), true);
    for (let i = 0; i < 70; i++) library.markUsed(photo(`p${i}`));
    const { favourites, recent } = await library.saved("image");
    expect(favourites.map((i) => i.id)).toEqual(["fav"]);
    expect(savedCount(db)).toBe(61);
    expect(recent).toHaveLength(24);
    expect(recent[0]!.id).toBe("p69");
  });

  it("seeds from past jobs once, the newest use winning", async () => {
    const { library, db } = setup();
    library.seedSaved(() => [
      { config: configOf("old"), at: "2026-01-01T00:00:00.000Z" },
      { config: configOf("mid"), at: "2026-02-01T00:00:00.000Z" },
      { config: configOf("old"), at: "2026-03-01T00:00:00.000Z" },
    ]);
    expect((await library.saved("image")).recent.map((i) => i.id)).toEqual(["old", "mid"]);

    library.seedSaved(() => [{ config: configOf("again"), at: "2026-04-01T00:00:00.000Z" }]);
    expect(savedCount(db)).toBe(2);

    db.deleteSavedMedia("pexels:image:old");
    db.deleteSavedMedia("pexels:image:mid");
    library.seedSaved(() => [{ config: configOf("later"), at: "2026-05-01T00:00:00.000Z" }]);
    expect(savedCount(db)).toBe(0);
  });

  it("stores nothing when a record fails half-way, and a later call seeds fully", async () => {
    const { library, db } = setup();
    const jobs = () => [
      { config: configOf("a"), at: "2026-01-01T00:00:00.000Z" },
      { config: configOf("b"), at: "2026-02-01T00:00:00.000Z" },
    ];
    const real = db.putSavedMedia.bind(db);
    let writes = 0;
    const spy = vi.spyOn(db, "putSavedMedia").mockImplementation((row) => {
      if (++writes === 2) throw new Error("disk full");
      real(row);
    });
    expect(() => library.seedSaved(jobs)).toThrow("disk full");
    spy.mockRestore();
    expect(savedCount(db)).toBe(0);
    expect(db.getCursor("saved:seeded")).toBeUndefined();

    library.seedSaved(jobs);
    expect((await library.saved("image")).recent.map((i) => i.id)).toEqual(["b", "a"]);
    expect(db.getCursor("saved:seeded")).toBeDefined();
  });

  it("never calls the loader once seeded", () => {
    const { library } = setup();
    library.seedSaved(() => [{ config: configOf("a"), at: "2026-01-01T00:00:00.000Z" }]);
    const load = vi.fn(() => [] as { config: VideoConfig; at: string }[]);
    library.seedSaved(load);
    expect(load).not.toHaveBeenCalled();
  });

  it("keeps saved media when the found list is cleared", () => {
    const { library, db } = setup();
    library.markUsed(photo("k"));
    library.forget();
    expect(savedCount(db)).toBe(1);
  });
});
