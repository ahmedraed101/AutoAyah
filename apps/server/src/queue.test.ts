import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Job, VideoConfig } from "@autoayah/core";
import { Db, type JobRow, type SeriesRow } from "./db/index.js";
import { RenderQueue, type RenderFn } from "./queue.js";

vi.mock("node:crypto", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:crypto")>();
  return { ...original, randomUUID: vi.fn() };
});

beforeEach(() => {
  // Any enqueue without a mocked id still inserts a unique, valid job id.
  vi.mocked(randomUUID).mockImplementation(() => `job-${counter++}` as ReturnType<typeof randomUUID>);
});

let counter = 0;
const databases: Array<{ db: Db; path: string }> = [];
function makeDb(): Db {
  const dbPath = path.join(tmpdir(), `aa-queue-test-${Date.now()}-${counter++}.db`);
  const db = new Db(dbPath);
  databases.push({ db, path: dbPath });
  return db;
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

function jobRow(id: string): JobRow {
  const iso = new Date(Date.parse("2026-01-01T00:00:00Z") + counter++ * 1000).toISOString();
  return {
    id,
    parent_id: null,
    config_hash: `h-${id}`,
    config_json: JSON.stringify({ surah: 1, from: 1, to: 1 }),
    status: "queued",
    progress: 0,
    output_url: null,
    output_paths_json: null,
    error: null,
    created_at: iso,
    updated_at: iso,
    started_at: null,
    finished_at: null,
  };
}

function linkSeries(db: Db, seriesId: string, unitKey: string, jobId: string) {
  const iso = new Date().toISOString();
  if (!db.getSeries(seriesId)) {
    db.insertSeries({ id: seriesId, name: seriesId, config_json: "{}", created_at: iso, updated_at: iso } satisfies SeriesRow);
  }
  db.upsertSeriesItem({ series_id: seriesId, unit_key: unitKey, job_id: jobId, created_at: iso });
}

/** Records start order; each render finishes immediately. */
function fastQueue(db: Db, maxConcurrent: number) {
  const started: string[] = [];
  const renderFn: RenderFn = async (job) => {
    started.push(job.id);
    return { url: `/out/${job.id}.mp4`, paths: [] };
  };
  return { queue: new RenderQueue(db, maxConcurrent, renderFn), started };
}

/** Holds every render open until release(), to observe in-flight state. */
function gatedQueue(db: Db, maxConcurrent: number) {
  const started: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const renderFn: RenderFn = async (job) => {
    started.push(job.id);
    await gate;
    return { url: `/out/${job.id}.mp4`, paths: [] };
  };
  return { queue: new RenderQueue(db, maxConcurrent, renderFn), started, release };
}

const settle = () => new Promise((r) => setTimeout(r, 10));

describe("RenderQueue lanes", () => {
  it("starts manual renders before series jobs", async () => {
    const db = makeDb();
    db.insertJob(jobRow("a1"));
    db.insertJob(jobRow("a2"));
    linkSeries(db, "s1", "u1", "a1");
    linkSeries(db, "s1", "u2", "a2");
    db.insertJob(jobRow("m1"));
    const { queue, started } = fastQueue(db, 1);
    queue.recover();
    await settle();
    expect(started[0]).toBe("m1");
  });

  it("takes turns between series lanes", async () => {
    const db = makeDb();
    db.insertJob(jobRow("a1"));
    db.insertJob(jobRow("a2"));
    db.insertJob(jobRow("b1"));
    db.insertJob(jobRow("b2"));
    linkSeries(db, "s1", "u1", "a1");
    linkSeries(db, "s1", "u2", "a2");
    linkSeries(db, "s2", "u1", "b1");
    linkSeries(db, "s2", "u2", "b2");
    const { queue, started } = fastQueue(db, 1);
    queue.recover();
    await settle();
    expect(started).toEqual(["a1", "b1", "a2", "b2"]);
  });

  it("renders a manual and a series job in parallel with two slots", async () => {
    const db = makeDb();
    db.insertJob(jobRow("m1"));
    db.insertJob(jobRow("a1"));
    linkSeries(db, "s1", "u1", "a1");
    const { queue, release } = gatedQueue(db, 2);
    queue.recover();
    await settle();
    expect(db.getJob("m1")!.status).toBe("rendering");
    expect(db.getJob("a1")!.status).toBe("rendering");
    release();
    await settle();
    expect(db.getJob("m1")!.status).toBe("done");
    expect(db.getJob("a1")!.status).toBe("done");
  });

  it("stop cancels only the queued jobs of a series", async () => {
    const db = makeDb();
    db.insertJob(jobRow("a1"));
    db.insertJob(jobRow("a2"));
    linkSeries(db, "s1", "u1", "a1");
    linkSeries(db, "s1", "u2", "a2");
    const { queue, release } = gatedQueue(db, 1);
    queue.recover();
    await settle();
    expect(queue.cancelSeriesQueued("s1")).toBe(1);
    expect(db.getJob("a2")!.status).toBe("cancelled");
    expect(db.getJob("a1")!.status).toBe("rendering");
    release();
    await settle();
  });

  it("numbers queue positions per lane", () => {
    const db = makeDb();
    db.insertJob(jobRow("m1"));
    db.insertJob(jobRow("a1"));
    db.insertJob(jobRow("a2"));
    linkSeries(db, "s1", "u1", "a1");
    linkSeries(db, "s1", "u2", "a2");
    const { queue } = fastQueue(db, 1);
    expect(queue.get("m1")!.queuePosition).toBe(1);
    expect(queue.get("m1")!.seriesId).toBeUndefined();
    expect(queue.get("a2")!.queuePosition).toBe(2);
    expect(queue.get("a2")!.seriesId).toBe("s1");
  });

  it("keeps manual priority after recover", async () => {
    const db = makeDb();
    db.insertJob({ ...jobRow("a1"), status: "rendering" });
    linkSeries(db, "s1", "u1", "a1");
    db.insertJob(jobRow("m1"));
    const { queue, started } = fastQueue(db, 1);
    queue.recover();
    await settle();
    expect(started[0]).toBe("m1");
  });

  it("a job linked to two series belongs to one lane", () => {
    const db = makeDb();
    db.insertJob(jobRow("j1"));
    linkSeries(db, "s1", "u1", "j1");
    linkSeries(db, "s2", "u1", "j1");
    const { queue } = fastQueue(db, 1);

    expect(queue.get("j1")!.seriesId).toBe("s1");
    expect(queue.list(50).find((job) => job.id === "j1")!.seriesId).toBe("s1");
    expect(db.queuedBySeries().get("s2") ?? []).toEqual([]);
    expect(queue.cancelSeriesQueued("s2")).toBe(0);
    expect(db.getJob("j1")!.status).toBe("queued");
    expect(queue.cancelSeriesQueued("s1")).toBe(1);
    expect(db.getJob("j1")!.status).toBe("cancelled");
  });

  it("rotation skips a drained lane", async () => {
    const db = makeDb();
    for (const id of ["a1", "a2", "b1", "c1", "c2"]) db.insertJob(jobRow(id));
    linkSeries(db, "s1", "u1", "a1");
    linkSeries(db, "s1", "u2", "a2");
    linkSeries(db, "s2", "u1", "b1");
    linkSeries(db, "s3", "u1", "c1");
    linkSeries(db, "s3", "u2", "c2");
    const { queue, started } = fastQueue(db, 1);
    queue.recover();
    await settle();
    expect(started).toEqual(["a1", "b1", "c1", "a2", "c2"]);
  });

  it("retry re-enters the series lane", async () => {
    const db = makeDb();
    db.insertJob({ ...jobRow("a1"), status: "cancelled" });
    linkSeries(db, "s1", "u1", "a1");
    db.insertJob(jobRow("m1"));
    const { queue, started } = fastQueue(db, 1);

    queue.retry("a1");
    expect(queue.get("a1")!.seriesId).toBe("s1");
    await settle();
    expect(started[0]).toBe("m1");
    expect(started[1]).toBe("a1");
  });

  it("filtered list carries lane positions", () => {
    const db = makeDb();
    db.insertJob(jobRow("m1"));
    db.insertJob(jobRow("a1"));
    db.insertJob(jobRow("a2"));
    linkSeries(db, "s1", "u1", "a1");
    linkSeries(db, "s1", "u2", "a2");
    const { queue } = fastQueue(db, 1);
    const listed = queue.list(50, ["queued"]);

    expect(listed).toHaveLength(3);
    expect(listed.find((job) => job.id === "m1")).toMatchObject({ queuePosition: 1 });
    expect(listed.find((job) => job.id === "m1")!.seriesId).toBeUndefined();
    expect(listed.find((job) => job.id === "a2")).toMatchObject({ queuePosition: 2, seriesId: "s1" });
  });

  it("a linked job is never manual, from its first emit", async () => {
    const db = makeDb();
    db.insertJob(jobRow("m1"));
    const iso = new Date().toISOString();
    db.insertSeries({ id: "s1", name: "s1", config_json: "{}", created_at: iso, updated_at: iso });
    const { queue, started } = fastQueue(db, 1);
    const seen: Array<string | undefined> = [];
    queue.events.on("j1", (job: Job) => seen.push(job.seriesId));

    vi.mocked(randomUUID).mockReturnValueOnce("j1" as ReturnType<typeof randomUUID>);
    queue.enqueue({ surah: 1, from: 1, to: 1 } as VideoConfig, undefined, { seriesId: "s1", unitKey: "u1" });
    await settle();
    expect(seen[0]).toBe("s1");
    expect(started[0]).toBe("m1");
  });
});

describe("RenderQueue removing finished jobs", () => {
  it("keeps a shared output file until the last job listing it is removed", () => {
    const db = makeDb();
    const dir = path.join(tmpdir(), `aa-queue-files-${randomUUID()}`);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "video.mp4");
    writeFileSync(file, "video");
    const finished = (id: string, hash: string) => ({
      ...jobRow(id),
      config_hash: hash,
      status: "done",
      output_paths_json: JSON.stringify([file]),
    });
    db.insertJob(finished("f1", "hash-one"));
    db.insertJob(finished("f2", "hash-two"));
    const { queue } = fastQueue(db, 1);

    queue.remove("f1");
    expect(existsSync(file)).toBe(true);
    queue.remove("f2");
    expect(existsSync(file)).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
});
