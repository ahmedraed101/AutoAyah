import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import express from "express";
import type { Job } from "@autoayah/core";
import { errorMessage } from "./http.js";

/** The name a download is saved as: control characters and path separators dropped, at most 200 characters. */
export function downloadName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.slice(0, 200).replace(/[\x00-\x1f\x7f/\\]/g, "").trim();
  return name || undefined;
}

/** Rendered output. `?download=<name>` makes the browser save the file under that name; a missing file gets no header. */
export function outputFiles(dir: string): express.RequestHandler {
  return express.static(dir, {
    setHeaders: (res) => {
      const name = downloadName(res.req.query.download);
      if (name) res.attachment(name);
    },
  });
}

const SOURCE_FILE = /\.(mp4|webm|png)$/i;
const VIDEO_FILE = /\.(mp4|webm)$/i;
const MAX_THUMB_RUNS = 2;
const MAX_THUMB_AT = 6 * 60 * 60;

export type ThumbDeps = {
  getJob: (id: string) => Job | null;
  thumbsDir: string;
  makeJpeg: (file: string) => Promise<Buffer>;
  fullJpeg: (job: Job, file: string, at?: number) => Promise<Buffer>;
};

/** First frame of a finished render as a small JPEG, cached on disk per job and source file version. */
export function thumbRoute({ getJob, thumbsDir, makeJpeg, fullJpeg }: ThumbDeps): express.Router {
  const router = express.Router();
  const pending = new Map<string, Promise<void>>();
  const waiting: Array<() => void> = [];
  let running = 0;

  // A finished run hands its slot straight to the next waiter, so the count never exceeds the limit.
  const limited = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running >= MAX_THUMB_RUNS) await new Promise<void>((resolve) => waiting.push(resolve));
    else running++;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };

  const ensureThumb = (file: string, source: string): Promise<void> => {
    const inFlight = pending.get(file);
    if (inFlight) return inFlight;
    const work = limited(async () => {
      const image = await makeJpeg(source);
      const tmp = `${file}.${randomUUID()}.tmp`;
      writeFileSync(tmp, image);
      renameSync(tmp, file);
    }).finally(() => pending.delete(file));
    pending.set(file, work);
    return work;
  };

  router.get("/api/jobs/:id/thumb", async (req, res) => {
    const job = getJob(req.params.id);
    const source = job?.status === "done" ? job.outputPaths?.find((p) => SOURCE_FILE.test(p) && existsSync(p)) : undefined;
    if (!job || !source) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    try {
      const file = path.join(thumbsDir, `${job.id}-${Math.round(statSync(source).mtimeMs)}.jpg`);
      if (!existsSync(file)) await ensureThumb(file, source);
      res.set({ "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable" });
      res.sendFile(path.resolve(file));
    } catch (e) {
      console.error("thumb", job.id, e);
      res.status(500).json({ error: errorMessage(e) });
    }
  });

  // The full-size frame at `?at=` seconds (default: the first ayah), saved as a download when `?download=` is given.
  router.get("/api/jobs/:id/thumbnail", async (req, res) => {
    const job = getJob(req.params.id);
    const source = job?.status === "done" ? job.outputPaths?.find((p) => VIDEO_FILE.test(p) && existsSync(p)) : undefined;
    if (!job || !source) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const asked = typeof req.query.at === "string" && req.query.at.trim() ? Number(req.query.at) : NaN;
    const at = Number.isFinite(asked) && asked >= 0 && asked <= MAX_THUMB_AT ? asked : undefined;
    try {
      const image = await limited(() => fullJpeg(job, source, at));
      const name = downloadName(req.query.download);
      if (name) res.attachment(name);
      res.set({ "Content-Type": "image/jpeg", "Cache-Control": "no-store" });
      res.send(image);
    } catch (e) {
      console.error("thumbnail", job.id, e);
      res.status(500).json({ error: errorMessage(e) });
    }
  });

  return router;
}
