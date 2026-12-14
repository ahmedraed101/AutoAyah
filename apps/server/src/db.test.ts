import { afterAll, describe, expect, it } from "vitest";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Db, type JobRow } from "./db/index.js";
import { RenderQueue } from "./queue.js";

const dirs: string[] = [];
const databases: Db[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "aa-db-test-"));
  dirs.push(dir);
  return dir;
}

function openTestDb(dir: string): Db {
  const db = new Db(path.join(dir, "autoayah.db"));
  databases.push(db);
  return db;
}

afterAll(() => {
  for (const db of databases) {
    try {
      db.raw.close();
    } catch {
      /* already closed */
    }
  }
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

let counter = 0;
function job(overrides: Partial<JobRow>): JobRow {
  return {
    id: `job-${counter++}`,
    parent_id: null,
    config_hash: `hash-${counter}`,
    config_json: "{}",
    status: "done",
    progress: 1,
    output_url: null,
    output_paths_json: null,
    error: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
    started_at: null,
    finished_at: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

describe("Db.rebaseOutputPaths", () => {
  it("rewrites stored paths into the new output folder and keeps updated_at", () => {
    const db = openTestDb(tempDir());
    const row = job({ output_paths_json: JSON.stringify(["/old/data/out/x.mp4"]) });
    db.insertJob(row);

    expect(db.rebaseOutputPaths("/new/data/out")).toBe(1);
    const after = db.getJob(row.id);
    expect(after?.output_paths_json).toBe(JSON.stringify([path.join("/new/data/out", "x.mp4")]));
    expect(after?.updated_at).toBe(row.updated_at);
  });

  it("rebases every path and leaves null values alone", () => {
    const db = openTestDb(tempDir());
    const withFiles = job({ output_paths_json: JSON.stringify(["/old/out/a.mp4", "/old/out/a.png"]) });
    const withoutFiles = job({ output_paths_json: null });
    db.insertJob(withFiles);
    db.insertJob(withoutFiles);

    expect(db.rebaseOutputPaths("/new/out")).toBe(1);
    expect(JSON.parse(db.getJob(withFiles.id)!.output_paths_json!)).toEqual([path.join("/new/out", "a.mp4"), path.join("/new/out", "a.png")]);
    expect(db.getJob(withoutFiles.id)?.output_paths_json).toBeNull();
  });

  it("skips rows that are not a JSON array of strings", () => {
    const db = openTestDb(tempDir());
    const broken = job({ output_paths_json: "{oops" });
    const object = job({ output_paths_json: JSON.stringify({ a: "/old/out/a.mp4" }) });
    const mixed = job({ output_paths_json: JSON.stringify(["/old/out/a.mp4", 2]) });
    for (const row of [broken, object, mixed]) db.insertJob(row);

    expect(db.rebaseOutputPaths("/new/out")).toBe(0);
    expect(db.getJob(broken.id)?.output_paths_json).toBe("{oops");
    expect(db.getJob(object.id)?.output_paths_json).toBe(JSON.stringify({ a: "/old/out/a.mp4" }));
    expect(db.getJob(mixed.id)?.output_paths_json).toBe(JSON.stringify(["/old/out/a.mp4", 2]));
  });

  it("returns 0 on a second run", () => {
    const db = openTestDb(tempDir());
    db.insertJob(job({ output_paths_json: JSON.stringify(["/old/out/x.mp4"]) }));
    expect(db.rebaseOutputPaths("/new/out")).toBe(1);
    expect(db.rebaseOutputPaths("/new/out")).toBe(0);
  });

  it("lets a copied data folder remove its own render and leave the original alone", () => {
    const base = tempDir();
    const origOut = path.join(base, "orig", "out");
    mkdirSync(origOut, { recursive: true });
    const origFile = path.join(origOut, "x.mp4");
    writeFileSync(origFile, "video");

    const original = openTestDb(path.join(base, "orig"));
    const row = job({ output_paths_json: JSON.stringify([origFile]) });
    original.insertJob(row);

    const copyDir = path.join(base, "copy");
    mkdirSync(path.join(copyDir, "out"), { recursive: true });
    const copyFile = path.join(copyDir, "out", "x.mp4");
    copyFileSync(origFile, copyFile);
    original.raw.exec(`VACUUM INTO '${path.join(copyDir, "autoayah.db")}'`);

    const copy = openTestDb(copyDir);
    expect(copy.rebaseOutputPaths(path.join(copyDir, "out"))).toBe(1);

    const queue = new RenderQueue(copy, 1, async () => {
      throw new Error("not rendering");
    });
    expect(queue.remove(row.id)).toBe(true);
    expect(existsSync(copyFile)).toBe(false);
    expect(existsSync(origFile)).toBe(true);
  });
});
