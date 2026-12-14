import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { presetSettings, VideoConfigSchema, type VideoConfig } from "@autoayah/core";
import { Db } from "./db/index.js";
import { DbStore } from "./stores.js";

const databases: Array<{ db: Db; path: string }> = [];
function makeDbPath(): string {
  return path.join(tmpdir(), `aa-stores-test-${randomUUID()}.db`);
}
function openTestDb(dbPath: string): Db {
  const db = new Db(dbPath);
  databases.push({ db, path: dbPath });
  return db;
}
function makeStore(): DbStore {
  return new DbStore(openTestDb(makeDbPath()), "test-secret");
}

afterAll(() => {
  for (const { db, path: dbPath } of databases) {
    try {
      db.raw.close();
    } catch {
      /* ignore */
    }
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        rmSync(`${dbPath}${suffix}`, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
});

const config = (surah: number, from = 1, to = 3) =>
  VideoConfigSchema.parse({ surah, from, to, reciter: "Alafasy_128kbps" });

describe("DbStore projects", () => {
  it("saving twice without an id creates two projects, even with identical config", () => {
    const store = makeStore();
    store.saveProject({ config: config(1) });
    store.saveProject({ config: config(1) });
    expect(store.listProjects()).toHaveLength(2);
  });

  it("saving with an id updates only that project", () => {
    const store = makeStore();
    const a = store.saveProject({ config: config(1) });
    const b = store.saveProject({ config: config(1, 2, 4) });
    store.saveProject({ id: a.id, config: config(1, 1, 9) });
    expect(store.listProjects()).toHaveLength(2);
    expect(store.getProject(a.id)?.config.to).toBe(9);
    expect(store.getProject(b.id)?.config.to).toBe(4);
  });

  it("changing the surah of a project never touches the others", () => {
    const store = makeStore();
    const a = store.saveProject({ config: config(1) });
    const b = store.saveProject({ config: config(1) });
    const updated = store.saveProject({ id: a.id, config: config(2) });
    expect(updated.id).toBe(a.id);
    expect(store.getProject(a.id)?.config.surah).toBe(2);
    expect(store.getProject(b.id)?.config.surah).toBe(1);
  });

  it("keeps the title when a save omits it", () => {
    const store = makeStore();
    const a = store.saveProject({ title: "Morning", config: config(1) });
    store.saveProject({ id: a.id, config: config(2) });
    expect(store.getProject(a.id)?.title).toBe("Morning");
  });

  it("renaming keeps updatedAt so the list does not reorder", () => {
    const store = makeStore();
    const a = store.saveProject({ title: "Old", config: config(1) });
    const renamed = store.renameProject(a.id, "New");
    expect(renamed?.title).toBe("New");
    expect(renamed?.updatedAt).toBe(a.updatedAt);
    expect(store.getProject(a.id)?.title).toBe("New");
    expect(store.renameProject("missing-id", "X")).toBeNull();
  });

  it("deleting and then putting the same project back restores it exactly", () => {
    const store = makeStore();
    const a = store.saveProject({ title: "Keep", config: config(1) });
    const snapshot = store.getProject(a.id);
    store.deleteProject(a.id);
    expect(store.getProject(a.id)).toBeNull();
    store.putProject(snapshot!);
    expect(store.getProject(a.id)).toEqual(snapshot);
  });

  it("opens a database made with the old projects table and keeps its rows", () => {
    const dbPath = makeDbPath();
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        config_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    legacy
      .prepare("INSERT INTO projects (id,name,config_json,created_at,updated_at) VALUES (?,?,?,?,?)")
      .run("old-1", "Al-Fatiha 1-7", JSON.stringify(config(1, 1, 7)), "2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z");
    legacy.close();

    const store = new DbStore(openTestDb(dbPath), "test-secret");
    const [project] = store.listProjects();
    expect(project?.id).toBe("old-1");
    expect(project?.title).toBeNull();
    expect(project?.config.to).toBe(7);

    const reopened = new DbStore(openTestDb(dbPath), "test-secret");
    expect(reopened.listProjects()).toHaveLength(1);
  });
});

it("putProject keeps a config that VideoConfigSchema would reject, unchanged", () => {
  const store = makeStore();
  const invalid = { ...config(1), from: 9, to: 2 } as unknown as VideoConfig;
  expect(VideoConfigSchema.safeParse(invalid).success).toBe(false);
  const project = {
    id: randomUUID(),
    name: "Stored",
    title: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    config: invalid,
  };
  store.putProject(project);
  expect(store.getProject(project.id)?.config).toEqual(invalid);
});

describe("DbStore presets", () => {
  const settings = presetSettings(config(1));

  it("skips a preset row whose settings cannot be read", () => {
    const db = openTestDb(makeDbPath());
    const store = new DbStore(db, "test-secret");
    const good = store.createPreset({ name: "Good", settings });
    db.raw
      .prepare("INSERT INTO presets (id,name,settings_json,is_default,created_at,updated_at) VALUES (?,?,?,?,?,?)")
      .run("broken", "Broken", "{oops", 0, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
    expect(store.listPresets().map((p) => p.id)).toEqual([good.id]);
  });

  it("counts and clears unreadable preset rows too", () => {
    const db = openTestDb(makeDbPath());
    const store = new DbStore(db, "test-secret");
    store.createPreset({ name: "Good", settings });
    db.raw
      .prepare("INSERT INTO presets (id,name,settings_json,is_default,created_at,updated_at) VALUES (?,?,?,?,?,?)")
      .run("broken", "Broken", "{oops", 0, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
    expect(store.listPresets()).toHaveLength(1);
    expect(store.countPresets()).toBe(2);
    expect(store.clearPresets()).toBe(2);
    expect(store.countPresets()).toBe(0);
  });

  it("keeps only one default preset", () => {
    const store = makeStore();
    const a = store.createPreset({ name: "A", settings, isDefault: true });
    const b = store.createPreset({ name: "B", settings, isDefault: true });
    let presets = store.listPresets();
    expect(presets.filter((p) => p.isDefault).map((p) => p.id)).toEqual([b.id]);

    store.putPreset({ ...a, isDefault: true, updatedAt: new Date().toISOString() });
    presets = store.listPresets();
    expect(presets.filter((p) => p.isDefault).map((p) => p.id)).toEqual([a.id]);
    expect(presets.find((p) => p.id === b.id)?.isDefault).toBe(false);
  });
});

describe("DbStore secrets", () => {
  it("reads keys saved under another secret listed in otherSecrets", () => {
    const db = openTestDb(makeDbPath());
    new DbStore(db, "a").setKeys({ pexels: "p" });
    expect(new DbStore(db, "b", ["a"]).getKeys()).toEqual({ pexels: "p" });
  });

  it("keeps keys readable with the old secret after saving through the new one", () => {
    const db = openTestDb(makeDbPath());
    new DbStore(db, "a").setKeys({ pexels: "p" });
    new DbStore(db, "b", ["a"]).setKeys({ pexels: "q" });
    expect(new DbStore(db, "a").getKeys()).toEqual({ pexels: "q" });
  });

  it("returns nothing when only an unknown secret is configured", () => {
    const db = openTestDb(makeDbPath());
    new DbStore(db, "a").setKeys({ pexels: "p" });
    new DbStore(db, "a").setJson("google_tokens", { refreshToken: "r" });
    const alone = new DbStore(db, "b");
    expect(alone.getKeys()).toEqual({});
    expect(alone.getJson("api_keys")).toBeNull();
    expect(alone.getJson("google_tokens")).toBeNull();
  });

  it("writes with the configured secret when nothing is saved yet", () => {
    const db = openTestDb(makeDbPath());
    new DbStore(db, "b", ["a"]).setKeys({ pexels: "x" });
    expect(new DbStore(db, "b").getKeys()).toEqual({ pexels: "x" });
    expect(new DbStore(db, "a").getKeys()).toEqual({});
  });

  it("writes google_tokens with the secret that already opens api_keys", () => {
    const db = openTestDb(makeDbPath());
    new DbStore(db, "a").setKeys({ pexels: "x" });
    new DbStore(db, "b", ["a"]).setJson("google_tokens", { refreshToken: "r" });
    expect(new DbStore(db, "a").getJson("google_tokens")).toEqual({ refreshToken: "r" });
  });

  it("migrateSecret moves keys saved under a legacy secret", () => {
    const db = openTestDb(makeDbPath());
    new DbStore(db, "legacy").setKeys({ pexels: "old" });
    new DbStore(db, "new").migrateSecret("legacy");
    expect(new DbStore(db, "new").getKeys()).toEqual({ pexels: "old" });
  });
});
