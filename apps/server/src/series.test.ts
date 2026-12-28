import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { VideoConfigSchema, hashConfig, type Job, type QuranDivisions, type VideoConfig } from "@autoayah/core";
import { Db } from "./db/index.js";
import type { MediaLibrary } from "./media-library.js";
import { SeriesService } from "./series.js";

const dbPaths: string[] = [];
afterAll(() => {
  for (const p of dbPaths) for (const suffix of ["", "-wal", "-shm"]) rmSync(`${p}${suffix}`, { force: true });
});

const divisions = async () => ({ juz: [], hizb: [], rub: [], page: [], manzil: [] }) as unknown as QuranDivisions;

function setup() {
  const dbPath = path.join(tmpdir(), `aa-series-test-${randomUUID()}.db`);
  dbPaths.push(dbPath);
  const db = new Db(dbPath);
  const created: VideoConfig[] = [];
  const createJob = (config: VideoConfig) => {
    created.push(config);
    return { id: `job-${created.length}`, configHash: hashConfig(config), config, status: "queued" } as unknown as Job;
  };
  const service = new SeriesService(db, {} as MediaLibrary, divisions, createJob);
  return { service, created };
}

const colour = { type: "color", fromAyah: 1, toAyah: 7, color: "#000000" };

describe("SeriesService.run", () => {
  it("queues a colour-background unit with the same hash as the config without a backgroundChange key", async () => {
    const { service, created } = setup();
    const template = VideoConfigSchema.parse({ surah: 1, from: 1, to: 7, reciter: "Alafasy_128kbps", backgrounds: [colour] });
    const series = service.create({ name: "one", unitKind: "surah", template, backgrounds: { mode: "template" }, platforms: [] });
    const result = await service.run(series.id, { type: "range", from: 1, to: 1 });
    expect(result?.queued).toBe(1);

    const config = created[0]!;
    const unit = (await service.units(series.id))![0]!;
    const legacy = VideoConfigSchema.parse({
      ...series.template,
      ...unit.range,
      export: "mp4",
      pngFrame: undefined,
      pngAyah: undefined,
      backgrounds: series.template.backgrounds,
    });
    expect(hashConfig(config)).toBe(hashConfig(legacy));
    expect("backgroundChange" in config).toBe(false);
  });

  it("keeps the backgroundChange of a template that has one", async () => {
    const { service, created } = setup();
    const template = VideoConfigSchema.parse({
      surah: 1,
      from: 1,
      to: 7,
      reciter: "Alafasy_128kbps",
      backgrounds: [colour],
      backgroundChange: { by: "seconds", seconds: 8 },
    });
    const series = service.create({ name: "two", unitKind: "surah", template, backgrounds: { mode: "template" }, platforms: [] });
    await service.run(series.id, { type: "range", from: 1, to: 1 });
    expect(created[0]!.backgroundChange).toEqual({ by: "seconds", seconds: 8 });
  });
});
