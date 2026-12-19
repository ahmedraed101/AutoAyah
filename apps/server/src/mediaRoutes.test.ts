import { afterAll, describe, expect, it } from "vitest";
import express from "express";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Job } from "@autoayah/core";
import { outputFiles, thumbRoute } from "./mediaRoutes.js";

const servers: Server[] = [];
const dirs: string[] = [];

afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "aa-media-routes-test-"));
  dirs.push(dir);
  return dir;
}

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

async function setup(job: Partial<Job> | null, makeJpeg: (file: string) => Promise<Buffer> = async () => jpeg) {
  const outDir = tempDir();
  const thumbsDir = path.join(tempDir(), "thumbs");
  mkdirSync(thumbsDir, { recursive: true });
  const source = path.join(outDir, "video.mp4");
  writeFileSync(source, Buffer.alloc(4096, 1));
  const app = express();
  app.use("/out", outputFiles(outDir));
  let calls = 0;
  app.use(
    thumbRoute({
      getJob: (id) => (job ? ({ id, status: "done", outputPaths: [source], ...job } as Job) : null),
      thumbsDir,
      makeJpeg: (file) => {
        calls++;
        return makeJpeg(file);
      },
    }),
  );
  const server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, () => resolve(started));
  });
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, thumbsDir, calls: () => calls };
}

describe("download names", () => {
  it("saves a file under an Arabic name with a UTF-8 filename*", async () => {
    const { base } = await setup(null);
    const res = await fetch(`${base}/out/video.mp4?download=${encodeURIComponent("سورة البقرة.mp4")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(res.headers.get("content-disposition")).toContain("filename*=UTF-8''");
  });

  it("serves the file without a download header when no name is given", async () => {
    const { base } = await setup(null);
    const res = await fetch(`${base}/out/video.mp4`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBeNull();
  });

  it("keeps Range requests working for a download", async () => {
    const { base } = await setup(null);
    const res = await fetch(`${base}/out/video.mp4?download=video.mp4`, { headers: { Range: "bytes=0-99" } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-disposition")).toContain("attachment");
  });

  it("sends no download header for a missing file", async () => {
    const { base } = await setup(null);
    const res = await fetch(`${base}/out/missing.mp4?download=missing.mp4`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-disposition")).toBeNull();
  });
});

describe("thumbnail route", () => {
  const thumbUrl = (base: string, id = "job-1") => `${base}/api/jobs/${id}/thumb`;

  it("makes the thumbnail once for repeated requests", async () => {
    const { base, calls } = await setup({});
    const first = await fetch(thumbUrl(base));
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/jpeg");
    expect(first.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    await first.arrayBuffer();
    const second = await fetch(thumbUrl(base));
    expect(second.status).toBe(200);
    await second.arrayBuffer();
    expect(calls()).toBe(1);
  });

  it("makes the thumbnail once for concurrent requests", async () => {
    const { base, calls } = await setup({}, async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return jpeg;
    });
    const responses = await Promise.all([fetch(thumbUrl(base)), fetch(thumbUrl(base)), fetch(thumbUrl(base))]);
    for (const res of responses) {
      expect(res.status).toBe(200);
      await res.arrayBuffer();
    }
    expect(calls()).toBe(1);
  });

  it("answers 404 for an unknown job", async () => {
    const { base, calls } = await setup(null);
    const res = await fetch(thumbUrl(base, "nope"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    expect(calls()).toBe(0);
  });

  it("answers 404 for a job that is not done", async () => {
    const { base, calls } = await setup({ status: "rendering" });
    const res = await fetch(thumbUrl(base));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    expect(calls()).toBe(0);
  });

  it("does not cache a failed thumbnail and retries on the next request", async () => {
    let attempts = 0;
    const { base, calls } = await setup({}, async () => {
      attempts++;
      if (attempts === 1) throw new Error("ffmpeg failed");
      return jpeg;
    });
    const failed = await fetch(thumbUrl(base));
    expect(failed.status).toBe(500);
    expect(failed.headers.get("cache-control")).toBeNull();
    await failed.arrayBuffer();
    const retry = await fetch(thumbUrl(base));
    expect(retry.status).toBe(200);
    await retry.arrayBuffer();
    expect(calls()).toBe(2);
  });
});
