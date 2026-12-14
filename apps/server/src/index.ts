import { createWriteStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import archiver from "archiver";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import multer from "multer";
import { ZodError, z } from "zod";
import {
  MediaRefSchema,
  PlatformIdSchema,
  PresetSchema,
  PresetSettingsSchema,
  ProjectSchema,
  SeriesInputSchema,
  TitleSchema,
  UnitSelectSchema,
  UploadInputSchema,
  VideoConfigSchema,
  clipAyahCount,
  clipSegments,
  renderFileName,
  type Job,
  type Project,
  type VideoConfig,
} from "@autoayah/core";
import { restFrame } from "@autoayah/templates";
import {
  createFsCache,
  createResolver,
  ensureDataDirs,
  entryMatches,
  evictLru,
  pinningCache,
  sliceMp3,
  summarizeLibrary,
  testQfConnection,
} from "@autoayah/data";
import {
  BUNDLED_AMBIENCE,
  detectPeopleInImage,
  detectorStatus,
  ensureAmbienceFiles,
  searchMedia,
  trackUnsplashDownload,
  warmDetector,
} from "@autoayah/media";
import { authMiddleware, authStatus, loginHandler } from "./auth.js";
import { openDb } from "./db/index.js";
import { DownloadManager, DownloadRequestSchema } from "./downloads.js";
import { LEGACY_DEFAULT_SECRET, loadEnv } from "./env.js";
import { BACKGROUND_ROUTE, MediaLibrary, PREVIEW_ROUTE, backgroundKey, previewKey } from "./media-library.js";
import { mountMcp } from "./mcp.js";
import { openApiSpec } from "./openapi.js";
import { isTerminal, RenderQueue } from "./queue.js";
import { SeriesService } from "./series.js";
import { buildProps, firstFrameJpeg, getServeUrl, renderJob } from "./render.js";
import { DbStore, type ApiKeys } from "./stores.js";
import { accessToken, connectTokens, consentUrl, newState, setThumbnail, uploadVideo, type StoredTokens } from "./youtube.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const env = loadEnv();
ensureDataDirs(env.dataDir);
mkdirSync(env.outDir, { recursive: true });

const db = openDb(env.dbPath);
const store = new DbStore(db, env.APP_SECRET);
if (!env.secretFromEnv) store.migrateSecret(LEGACY_DEFAULT_SECRET);
// Verdicts recorded while the detector was unavailable were never checked; drop them so they get re-checked.
db.deleteVerdictsByMethod("unchecked");
const cache = createFsCache(env.dataDir);
const mediaLibrary = new MediaLibrary(db, cache);

if (env.APP_MODE === "hosted" && !env.APP_PASSWORD) {
  console.warn("[autoayah] APP_MODE=hosted without APP_PASSWORD: anyone who can reach this server can render videos.");
}

const ambienceDir = path.join(env.dataDir, "ambience");
ensureAmbienceFiles(ambienceDir);
for (const legacy of ["rain", "wind", "ocean", "forest"].map((id) => path.join(ambienceDir, `${id}.mp3`))) {
  if (existsSync(legacy) && statSync(legacy).size === 0) rmSync(legacy);
}
warmDetector();

function qfCreds() {
  const keys = store.getKeys();
  const clientId = keys.qfClientId ?? env.QF_CLIENT_ID;
  const clientSecret = keys.qfClientSecret ?? env.QF_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, env: env.QF_ENV };
}

/** The Google OAuth client saved in Settings; YouTube publishing needs it plus a connected account. */
function googleClient() {
  const keys = store.getKeys();
  return keys.googleClientId && keys.googleClientSecret
    ? { clientId: keys.googleClientId, clientSecret: keys.googleClientSecret }
    : null;
}

const youtubeTokens = () => store.getJson<StoredTokens>("google_tokens");

function resolver() {
  return createResolver({ cache, qf: qfCreds(), dataDir: env.dataDir });
}

const downloads = new DownloadManager(() => createResolver({ cache: pinningCache(cache), qf: qfCreds(), dataDir: env.dataDir }));

const LibraryTargetSchema = z.object({
  type: z.enum(["recitation", "mushaf", "tafsir", "translation", "text", "backgrounds", "imports", "app"]),
  id: z.string().min(1).max(300),
  surah: z.number().int().min(1).max(114).optional(),
});

const limits = { maxSeconds: env.MAX_VIDEO_SECONDS };
const assetBaseUrl = `http://127.0.0.1:${env.PORT}`;

const templatesEntry = path.resolve(__dirname, "../../../packages/templates/src/remotion/index.tsx");

function checkRange(config: VideoConfig) {
  if (env.MAX_AYAT_PER_VIDEO && clipAyahCount(config) > env.MAX_AYAT_PER_VIDEO) {
    throw new Error(`This server allows at most ${env.MAX_AYAT_PER_VIDEO} ayat per video`);
  }
}

async function preview(config: VideoConfig, draft = false) {
  checkRange(config);
  return buildProps(await mediaLibrary.localize(config, false), resolver(), limits, draft);
}

function createJob(config: VideoConfig, seriesLink?: { seriesId: string; unitKey: string }): Job {
  checkRange(config);
  if (env.RENDER_LIMIT_PER_DAY) {
    const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
    if (queue.countSince(dayStart) >= env.RENDER_LIMIT_PER_DAY) throw new Error("Daily render limit reached");
  }
  return queue.enqueue(config, undefined, seriesLink);
}

const queue = new RenderQueue(db, env.MAX_CONCURRENT_RENDERS, async (queued, onProgress, signal) => {
  const job = { ...queued, config: await mediaLibrary.localize(queued.config, true) };
  const common = { resolver: resolver(), outDir: env.outDir, entryPoint: templatesEntry, assetBaseUrl, limits, signal };
  if (job.config.export !== "batch") return renderJob(job, { ...common, onProgress });

  const ayat = clipSegments(job.config).flatMap((s) => Array.from({ length: s.to - s.from + 1 }, (_, i) => [s.surah, s.from + i] as const));
  // Per-ayah videos go to a private folder so they never clash with (or delete) standalone renders of the same ayah.
  const workDir = path.join(env.outDir, `.batch-${job.id}`);
  try {
    const paths: string[] = [];
    for (const [i, [surah, a]] of ayat.entries()) {
      if (signal.aborted) throw new Error("cancelled");
      const childConfig: VideoConfig = { ...job.config, surah, from: a, toSurah: null, to: a, range: null, export: "mp4" };
      const result = await renderJob(
        { ...job, id: `${job.id}-${surah}-${a}`, config: childConfig },
        { ...common, outDir: workDir, onProgress: (p) => onProgress((i + p) / ayat.length) },
      );
      paths.push(...result.paths);
    }
    const zipName = renderFileName(job.config);
    const zipPath = path.join(env.outDir, zipName);
    await new Promise<void>((resolve, reject) => {
      const output = createWriteStream(zipPath);
      const archive = archiver("zip", { zlib: { level: 1 } });
      output.on("close", () => resolve());
      output.on("error", reject);
      archive.on("error", reject);
      archive.pipe(output);
      for (const p of paths) archive.file(p, { name: path.basename(p) });
      void archive.finalize();
    });
    return { url: `/out/${zipName}`, paths: [zipPath] };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

queue.recover();

const seriesService = new SeriesService(db, mediaLibrary, () => resolver().getDivisions(), createJob);

if (env.VIDEO_RETENTION_HOURS) {
  const hours = env.VIDEO_RETENTION_HOURS;
  queue.cleanupOlderThan(hours);
  setInterval(() => queue.cleanupOlderThan(hours), 3600_000).unref();
}
if (env.CACHE_MAX_GB) {
  const maxBytes = env.CACHE_MAX_GB * 1024 ** 3;
  setInterval(() => void evictLru(cache, maxBytes), 600_000).unref();
}

const app = express();
app.set("trust proxy", "loopback");
// The web app is same-origin (served here, or proxied by Vite in dev); other sites must not drive the API from a visitor's browser.
app.use(cors({ origin: new URL(env.PUBLIC_URL).origin, credentials: true }));
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());
app.use(authMiddleware(env));

/** Uploads are served back from this origin, so only these types (never HTML or SVG) are accepted, saved under our own extension. */
const UPLOAD_TYPES: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
};
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype in UPLOAD_TYPES),
});

function errorMessage(e: unknown): string {
  if (e instanceof ZodError) return e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
  return (e as Error).message ?? String(e);
}

const handle =
  (fn: (req: express.Request, res: express.Response) => Promise<unknown>) =>
  (req: express.Request, res: express.Response) =>
    fn(req, res).catch((e: unknown) => {
      console.error(req.method, req.url, e);
      if (!res.headersSent) res.status(400).json({ error: errorMessage(e) });
    });

const notFound = (res: express.Response) => void res.status(404).json({ error: "not found" });

app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.get("/api/auth/status", authStatus(env));
app.post("/api/auth/login", loginHandler(env));
app.get("/openapi.json", (_req, res) => res.json(openApiSpec(env.PUBLIC_URL)));

app.get(
  "/api/config",
  handle(async (_req, res) => {
    res.json({
      appMode: env.APP_MODE,
      storageMode: env.storageMode,
      showDownloads: env.showDownloads,
      hasPassword: Boolean(env.APP_PASSWORD),
      qfConnected: Boolean(qfCreds()),
      youtubeConnected: Boolean(googleClient() && youtubeTokens()?.refreshToken),
      youtubeChannel: youtubeTokens()?.channel ?? null,
      publicUrl: env.PUBLIC_URL,
      capabilities: await resolver().capabilities(),
      limits: {
        maxAyatPerVideo: env.MAX_AYAT_PER_VIDEO ?? null,
        maxVideoSeconds: env.MAX_VIDEO_SECONDS ?? null,
        renderLimitPerDay: env.RENDER_LIMIT_PER_DAY ?? null,
      },
      peopleDetector: detectorStatus(),
    });
  }),
);
app.get(
  "/api/storage",
  handle(async (_req, res) => {
    // What a bulk cleanup would touch, so Settings can show it before asking.
    const done = db.jobsByStatus("done");
    let renderBytes = 0;
    for (const row of done) {
      for (const p of row.output_paths_json ? (JSON.parse(row.output_paths_json) as string[]) : []) {
        if (existsSync(p)) renderBytes += statSync(p).size;
      }
    }
    res.json({
      renders: done.length,
      renderBytes,
      projects: store.listProjects().length,
      series: seriesService.list().length,
      cacheEntries: (await cache.list()).length,
      cacheBytes: await cache.totalBytes(),
    });
  }),
);

app.get("/api/surahs", handle(async (_req, res) => res.json(await resolver().getSurahs())));
app.get("/api/reciters", handle(async (_req, res) => res.json(await resolver().getReciters())));
app.get("/api/divisions", handle(async (_req, res) => res.json(await resolver().getDivisions())));
app.get("/api/tafsirs", handle(async (_req, res) => res.json(await resolver().getTafsirs())));
app.get("/api/translations", handle(async (_req, res) => res.json(await resolver().getTranslations())));

app.post(
  "/api/preview",
  handle(async (req, res) => res.json(await preview(VideoConfigSchema.parse(req.body), req.query.draft === "1"))),
);

const JobsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(5000).optional(),
  status: z.enum(["queued", "rendering", "done", "failed", "cancelled", "active"]).optional(),
});
app.get(
  "/api/jobs",
  handle(async (req, res) => {
    const { limit, status } = JobsQuerySchema.parse(req.query);
    // "active" is the pair a progress poll needs. On its own it means every queued or rendering job, however
    // many that is; a page showing the whole history asks for `limit` explicitly instead of the 50 newest.
    const statuses = status === "active" ? (["queued", "rendering"] as const) : status ? [status] : undefined;
    res.json(queue.list(limit ?? (statuses ? 5000 : 50), statuses));
  }),
);
app.post(
  "/api/jobs",
  handle(async (req, res) => {
    const config = VideoConfigSchema.parse(req.body);
    await preview(config); // fail fast on bad ranges / limits before queueing
    res.json(createJob(config));
  }),
);
app.get("/api/jobs/:id", (req, res) => {
  const job = queue.get(req.params.id);
  if (!job) return notFound(res);
  res.json(job);
});
app.delete("/api/jobs/:id", (req, res) => {
  if (!queue.remove(req.params.id)) return notFound(res);
  res.json({ ok: true });
});
app.post("/api/jobs/:id/cancel", (req, res) => {
  const job = queue.cancel(req.params.id);
  if (!job) return notFound(res);
  res.json(job);
});
app.post("/api/jobs/:id/retry", (req, res) => {
  const job = queue.retry(req.params.id);
  if (!job) return notFound(res);
  res.json(job);
});
app.get("/api/jobs/:id/events", (req, res) => {
  const id = req.params.id;
  const current = queue.get(id);
  if (!current) return notFound(res);
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
  const close = () => {
    clearInterval(heartbeat);
    queue.events.off(id, onUpdate);
    res.end();
  };
  const onUpdate = (job: Job | null) => {
    if (!job) return;
    res.write(`data: ${JSON.stringify(job)}\n\n`);
    if (isTerminal(job.status)) close();
  };
  queue.events.on(id, onUpdate);
  req.on("close", close);
  onUpdate(current);
});

// Bulk cleanup for Settings: finished renders go with their files; queued, running and failed jobs stay.
app.post(
  "/api/jobs/clear",
  handle(async (_req, res) => {
    let removed = 0;
    for (const row of db.jobsByStatus("done")) if (queue.remove(row.id)) removed++;
    res.json({ removed });
  }),
);

// Projects (self-hosted DB)
const requireDbStorage = (res: express.Response) => {
  if (env.storageMode === "db") return true;
  res.status(400).json({ error: "Projects and keys are stored in the browser in hosted mode" });
  return false;
};
app.get("/api/projects", (_req, res) => {
  if (requireDbStorage(res)) res.json(store.listProjects());
});
app.post(
  "/api/projects",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const config = VideoConfigSchema.parse(req.body?.config ?? {});
    const id = typeof req.body?.id === "string" && req.body.id ? req.body.id : undefined;
    const title = TitleSchema.nullable().optional().parse(req.body?.title);
    res.json(store.saveProject({ id, title, config }));
  }),
);
app.put(
  "/api/projects/:id",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    // Stored configs may predate today's schema; the editor validates on open.
    const project = ProjectSchema.extend({ config: z.record(z.string(), z.unknown()) }).parse(req.body) as Project;
    if (project.id !== req.params.id) throw new Error("project id does not match the URL");
    res.json(store.putProject(project));
  }),
);
app.patch(
  "/api/projects/:id",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const { title } = z.object({ title: TitleSchema.nullable() }).parse(req.body ?? {});
    const project = store.renameProject(req.params.id as string, title);
    if (!project) return notFound(res);
    res.json(project);
  }),
);
app.delete("/api/projects/:id", (req, res) => {
  if (!requireDbStorage(res)) return;
  store.deleteProject(req.params.id);
  res.json({ ok: true });
});
app.get(
  "/api/presets",
  handle(async (_req, res) => {
    if (!requireDbStorage(res)) return;
    res.json(store.listPresets());
  }),
);
app.post(
  "/api/presets",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const body = z
      .object({ name: TitleSchema, settings: PresetSettingsSchema, isDefault: z.boolean().optional() })
      .parse(req.body ?? {});
    res.json(store.createPreset(body));
  }),
);
app.put(
  "/api/presets/:id",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const preset = PresetSchema.parse(req.body);
    if (preset.id !== req.params.id) throw new Error("preset id does not match the URL");
    res.json(store.putPreset(preset));
  }),
);
app.delete(
  "/api/presets/:id",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    store.deletePreset(req.params.id as string);
    res.json({ ok: true });
  }),
);
app.post(
  "/api/projects/clear",
  handle(async (_req, res) => {
    if (!requireDbStorage(res)) return;
    const projects = store.listProjects();
    for (const p of projects) store.deleteProject(p.id);
    res.json({ removed: projects.length });
  }),
);

// Automation series, the tracker, and upload ticks. Jobs stay in the render queue; deleting a series does not delete them.
app.get("/api/series", (_req, res) => {
  if (requireDbStorage(res)) res.json(seriesService.list());
});
app.post(
  "/api/series",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    res.json(seriesService.create(SeriesInputSchema.parse(req.body ?? {})));
  }),
);
app.get("/api/series/:id", (req, res) => {
  if (!requireDbStorage(res)) return;
  const series = seriesService.get(req.params.id);
  if (!series) return notFound(res);
  res.json(series);
});
app.put(
  "/api/series/:id",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const saved = seriesService.update(req.params.id as string, SeriesInputSchema.parse(req.body ?? {}));
    if (!saved) return notFound(res);
    res.json(saved);
  }),
);
app.delete("/api/series/:id", (req, res) => {
  if (!requireDbStorage(res)) return;
  if (!seriesService.remove(req.params.id)) return notFound(res);
  res.json({ ok: true });
});
app.post(
  "/api/series/clear",
  handle(async (_req, res) => {
    if (!requireDbStorage(res)) return;
    let removed = 0;
    for (const s of seriesService.list()) if (seriesService.remove(s.id)) removed++;
    res.json({ removed });
  }),
);
app.get(
  "/api/series/:id/units",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const units = await seriesService.units(req.params.id as string);
    if (!units) return notFound(res);
    res.json({ units });
  }),
);
app.post(
  "/api/series/:id/run",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const body = z.object({ select: UnitSelectSchema, regenerate: z.boolean().optional() }).parse(req.body ?? {});
    const result = await seriesService.run(req.params.id as string, body.select, { regenerate: body.regenerate });
    if (!result) return notFound(res);
    res.json(result);
  }),
);
app.post("/api/series/:id/stop", (req, res) => {
  if (!requireDbStorage(res)) return;
  if (!db.getSeries(req.params.id)) return notFound(res);
  res.json({ cancelled: queue.cancelSeriesQueued(req.params.id) });
});
app.put(
  "/api/uploads",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const body = UploadInputSchema.parse(req.body ?? {});
    if (!queue.get(body.jobId) && !db.hasSeriesJob(body.jobId)) return notFound(res);
    res.json(seriesService.setUpload(body));
  }),
);
app.delete("/api/uploads/:jobId/:platform", (req, res) => {
  if (!requireDbStorage(res)) return;
  const platform = PlatformIdSchema.safeParse(req.params.platform);
  if (!platform.success || (!queue.get(req.params.jobId) && !db.hasSeriesJob(req.params.jobId))) return notFound(res);
  seriesService.clearUpload(req.params.jobId, platform.data);
  res.json({ ok: true });
});
app.get("/api/published", (_req, res) => {
  if (requireDbStorage(res)) res.json(seriesService.published());
});

// API keys (self-hosted)
const KEY_NAMES = ["pexels", "unsplash", "pixabay", "freesound", "qfClientId", "qfClientSecret", "googleClientId", "googleClientSecret"] as const;
app.get("/api/keys", (_req, res) => {
  if (env.storageMode !== "db") return void res.json({ storage: "browser" });
  const keys = store.getKeys();
  res.json({ storage: "db", ...Object.fromEntries(KEY_NAMES.map((k) => [k, Boolean(keys[k])])) });
});
app.put(
  "/api/keys",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const next: ApiKeys = { ...store.getKeys() };
    for (const k of KEY_NAMES) {
      const v = req.body?.[k];
      if (typeof v === "string" && v.trim()) next[k] = v.trim();
      if (v === null) delete next[k];
    }
    store.setKeys(next);
    res.json({ ok: true });
  }),
);

app.post(
  "/api/qf/test",
  handle(async (req, res) => {
    const body = req.body as ApiKeys;
    const stored = store.getKeys();
    const creds = {
      clientId: body.qfClientId || stored.qfClientId || env.QF_CLIENT_ID || "",
      clientSecret: body.qfClientSecret || stored.qfClientSecret || env.QF_CLIENT_SECRET || "",
      env: env.QF_ENV,
    };
    if (!creds.clientId || !creds.clientSecret) throw new Error("QF credentials required");
    res.json(await testQfConnection(creds));
  }),
);

// YouTube publishing (self-hosted): sign in once with Google, then upload finished renders from this server.
const oauthStates = new Map<string, number>();
app.get(
  "/api/youtube/connect",
  handle(async (_req, res) => {
    if (!requireDbStorage(res)) return;
    const client = googleClient();
    if (!client) throw new Error("Save the Google Client ID and Secret first, then connect");
    for (const [state, at] of oauthStates) if (at < Date.now() - 600_000) oauthStates.delete(state);
    const state = newState();
    oauthStates.set(state, Date.now());
    res.redirect(consentUrl(client, env.PUBLIC_URL, state));
  }),
);
app.get(
  "/api/youtube/callback",
  handle(async (req, res) => {
    // Google redirects a browser here: failures go back to Settings with the message, never as JSON.
    const fail = (message: string) => res.redirect(`/settings?youtube=error&message=${encodeURIComponent(message)}`);
    if (env.storageMode !== "db") return fail("YouTube publishing needs self-hosted (database) storage");
    const client = googleClient();
    const { code, error, state } = req.query;
    if (typeof error === "string" && error) return fail(error);
    if (!client || typeof code !== "string" || typeof state !== "string" || !oauthStates.get(state)) {
      return fail("The sign-in attempt expired or is invalid — try again");
    }
    oauthStates.delete(state);
    try {
      const tokens = await connectTokens(client, env.PUBLIC_URL, code);
      if (!tokens.refreshToken) return fail("Google returned no refresh token — connect with the account that owns the channel");
      store.setJson("google_tokens", tokens);
      res.redirect("/settings?youtube=connected");
    } catch (e) {
      fail((e as Error).message);
    }
  }),
);
app.delete("/api/youtube/token", (_req, res) => {
  if (env.storageMode === "db") store.deleteJson("google_tokens");
  res.json({ ok: true });
});
/** One progress slot per job, replaced by each new attempt. Kept in memory only. */
type YoutubeUploadProgress = {
  progress: number;
  done: boolean;
  url?: string;
  error?: string;
  /** Set once the run finishes: false means YouTube kept the automatic thumbnail, and why is in `thumbnailError`. */
  thumbnail?: boolean;
  thumbnailError?: string;
  /** The frame the thumbnail was taken from, so a repair reuses the exact one. */
  thumbnailAt?: number;
};
const youtubeUploads = new Map<string, YoutubeUploadProgress>();
app.get("/api/youtube/progress", (_req, res) => {
  if (env.storageMode !== "db") return void res.json({ uploads: {} });
  res.json({ uploads: Object.fromEntries(youtubeUploads) });
});

/** YouTube's published unit costs; uploads dominate, thumbnails are cheap. The daily quota is 10,000 units. */
const YT_UPLOAD_UNITS = 1600;
const YT_THUMBNAIL_UNITS = 50;
const YT_DAILY_UNITS = 10_000;
const YT_USAGE_KEY = "youtube_usage";

const PT_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Google's quota day ends at midnight US Pacific. The app's own meter follows the same boundary, so "today"
 * here means the same day as the console quota page, whatever timezone the server runs in.
 */
function ptDayKey(at: number): string {
  return PT_DAY.format(new Date(at));
}

/** The next PT midnight after `at`, to the second — found by walking the day boundary and bisecting it. */
function nextPtMidnight(at: number): number {
  const day = ptDayKey(at);
  let before = at;
  let after = at + 30 * 60_000;
  while (ptDayKey(after) === day) {
    before = after;
    after += 30 * 60_000;
  }
  while (after - before > 1000) {
    const mid = Math.floor((before + after) / 2);
    if (ptDayKey(mid) === day) before = mid;
    else after = mid;
  }
  return after;
}

type YtUsageEntry = {
  /** Epoch ms of the call. */
  at: number;
  kind: "upload" | "thumbnail" | "refused";
  units: number;
  jobId?: string;
};

/** The last two days of calls, enough for the rolling 24h view and the current PT day. */
function ytUsage(): YtUsageEntry[] {
  const cutoff = Date.now() - 48 * 60 * 60_000;
  return (store.getJson<YtUsageEntry[]>(YT_USAGE_KEY) ?? []).filter((e) => Number.isFinite(e.at) && e.at > cutoff);
}

function logYtUsage(entry: Omit<YtUsageEntry, "at">) {
  try {
    store.setJson(YT_USAGE_KEY, [...ytUsage(), { ...entry, at: Date.now() }]);
  } catch (e) {
    // Bookkeeping must never break a publish.
    console.warn("[youtube] usage not recorded", e);
  }
}

/**
 * What the app itself has spent of today's YouTube quota, and the last refusal the channel gave. It cannot
 * know uploads made elsewhere or the channel's unpublished upload cap, so this is a self-tracked estimate.
 */
app.get("/api/youtube/quota", (_req, res) => {
  if (env.storageMode !== "db") return void res.json({ enabled: false });
  const now = Date.now();
  const day = ptDayKey(now);
  const entries = ytUsage();
  const today = entries.filter((e) => e.kind !== "refused" && ptDayKey(e.at) === day);
  const last24h = entries.filter((e) => now - e.at <= 24 * 60 * 60_000);
  const used = today.reduce((sum, e) => sum + e.units, 0);
  const refusal = last24h.filter((e) => e.kind === "refused").pop();
  res.json({
    enabled: true,
    todayUnits: used,
    todayUploads: today.filter((e) => e.kind === "upload").length,
    uploadsLeft: Math.max(0, Math.floor((YT_DAILY_UNITS - used) / YT_UPLOAD_UNITS)),
    last24hUploads: last24h.filter((e) => e.kind === "upload").length,
    resetsAt: new Date(Math.floor(nextPtMidnight(now) / 1000) * 1000).toISOString(),
    limitHitAt: refusal ? new Date(refusal.at).toISOString() : undefined,
  });
});
/**
 * Where the thumbnail should come from: the first ayah on screen, fully faded in. A video with a recited
 * or written Basmalah opens with that slide instead, and every slide after the first takes a few frames to
 * fade in — `restFrame` is where the app itself lands when jumping to an ayah.
 */
async function thumbnailFrame(config: VideoConfig): Promise<{ at: number; duration: number }> {
  try {
    const { timeline } = await preview(config);
    const slide = timeline.slides.find((s) => !s.ayah.basmalaIntro);
    return { at: slide ? restFrame(slide) / timeline.fps : 0, duration: timeline.totalSeconds };
  } catch {
    return { at: 0, duration: 0 }; // the literal first frame is a fine fallback
  }
}

const thumbnailAt = async (config: VideoConfig) => (await thumbnailFrame(config)).at;

/** The MP4 a published video is read from; the thumbnail is always a frame of the finished render. */
function finishedMp4(jobId: string): { job: Job; file: string } | { error: string } {
  const job = queue.get(jobId);
  const file = job?.status === "done" ? job.outputPaths?.find((p) => p.endsWith(".mp4")) : undefined;
  if (!job || !file || !existsSync(file)) return { error: "That video has no finished MP4 on disk — render it again first" };
  return { job, file };
}

/** "https://youtu.be/ID" (or a watch URL) → the video id `thumbnails/set` needs. */
function youtubeVideoId(url: string): string | undefined {
  return /youtu\.be\/([\w-]{6,})/.exec(url)?.[1] ?? /[?&]v=([\w-]{6,})/.exec(url)?.[1];
}

/** Applies the thumbnail to an already-published video, without touching the upload. */
async function applyThumbnail(token: string, videoId: string, file: string, at: number) {
  const result = await setThumbnail(token, videoId, await firstFrameJpeg(file, at));
  if (!result.ok) console.warn(`[youtube] thumbnail for ${videoId} refused: ${result.error}`);
  return result;
}

/** Where the publish sheet's frame starts, before any nudge: the first ayah, from the video itself. */
app.get(
  "/api/youtube/thumbnail/:jobId/time",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const found = finishedMp4(String(req.params.jobId));
    if ("error" in found) throw new Error(found.error);
    res.json(await thumbnailFrame(found.job.config));
  }),
);

/** The exact image the upload would send at `at` — the sheet's preview, and the repair button's source. */
app.get(
  "/api/youtube/thumbnail/:jobId",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const found = finishedMp4(String(req.params.jobId));
    if ("error" in found) throw new Error(found.error);
    const asked = z.coerce.number().min(0).max(6 * 60 * 60).safeParse(req.query.at);
    const at = asked.success ? asked.data : await thumbnailAt(found.job.config);
    // A nudge past the last frame still answers with a picture: the opening one is nearest to the choice.
    const jpeg = await firstFrameJpeg(found.file, at).catch(() => firstFrameJpeg(found.file, 0));
    res.set("Cache-Control", "no-store").type("image/jpeg").send(jpeg);
  }),
);

/** Re-applies the thumbnail of a video that is already on the channel. Costs thumbnail quota only. */
app.post(
  "/api/youtube/thumbnail",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const body = z
      .object({ jobId: z.string().min(1), at: z.number().min(0).max(6 * 60 * 60).optional() })
      .parse(req.body ?? {});
    const client = googleClient();
    const stored = youtubeTokens();
    if (!client || !stored?.refreshToken) throw new Error("Connect YouTube in Settings first");
    const found = finishedMp4(body.jobId);
    if ("error" in found) throw new Error(found.error);
    const row = db.listUploads([body.jobId]).find((u) => u.platform === "youtube" && u.url);
    const videoId = row?.url ? youtubeVideoId(row.url) : undefined;
    if (!videoId) throw new Error("That video is not on the channel yet — publish it first");
    const { token, stored: refreshed } = await accessToken(client, stored);
    store.setJson("google_tokens", refreshed);
    const at = body.at ?? (await thumbnailAt(found.job.config));
    logYtUsage({ kind: "thumbnail", units: YT_THUMBNAIL_UNITS, jobId: body.jobId });
    const result = await applyThumbnail(token, videoId, found.file, at);
    if (!result.ok) throw new Error(result.error ?? "YouTube refused the thumbnail");
    res.json({ ok: true, videoId, at, thumbnail: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg` });
  }),
);
app.post(
  "/api/youtube/upload",
  handle(async (req, res) => {
    if (!requireDbStorage(res)) return;
    const body = z
      .object({
        jobId: z.string().min(1),
        title: z.string().trim().min(1).max(100),
        description: z.string().max(5000).optional(),
        // YouTube's own limits: 30 keywords, 500 characters of them together.
        tags: z
          .array(z.string().trim().min(1).max(100))
          .max(30)
          .refine((tags) => tags.join(",").length <= 500, "Keywords are over YouTube's 500-character limit")
          .optional(),
        privacyStatus: z.enum(["private", "unlisted", "public"]).default("unlisted"),
        /** The frame the sheet previewed; absent means "the first ayah". */
        thumbnailAt: z.number().min(0).max(6 * 60 * 60).optional(),
      })
      .parse(req.body ?? {});
    const client = googleClient();
    const stored = youtubeTokens();
    if (!client || !stored?.refreshToken) throw new Error("Connect YouTube in Settings first");
    const job = queue.get(body.jobId);
    const file = job?.status === "done" ? job.outputPaths?.find((p) => p.endsWith(".mp4")) : undefined;
    if (!job || !file || !existsSync(file)) throw new Error("That video has no finished MP4 on disk — render it again first");
    const entry: YoutubeUploadProgress = { progress: 0, done: false };
    youtubeUploads.set(body.jobId, entry);
    // A token refresh is quick and its failure is the caller's to fix; the upload itself is not.
    const { token, stored: refreshed } = await accessToken(client, stored);
    store.setJson("google_tokens", refreshed);

    // The upload lasts as long as the video takes to send, so answer now and let the sheet follow the
    // progress map. A reload, a sleeping laptop or a dropped socket no longer interrupts the upload.
    res.status(202).json({ started: true, jobId: body.jobId });
    logYtUsage({ kind: "upload", units: YT_UPLOAD_UNITS, jobId: body.jobId });

    void (async () => {
      try {
        const video = await uploadVideo(token, await readFile(file), body, (fraction) => {
          entry.progress = fraction;
        });
        // The video is up from this point. Record the tick and the link before anything that could still fail
        // (the thumbnail), so a later error can never make a published video look unpublished.
        seriesService.setUpload({ jobId: body.jobId, platform: "youtube", url: video.url });
        entry.url = video.url;
        // The thumbnail is a frame of the finished video — the one the sheet previewed, or the first ayah.
        // A refusal (channel not verified for custom thumbnails, quota, bad image) keeps the video up and is
        // reported with YouTube's own wording instead of disappearing.
        const at = body.thumbnailAt ?? (await thumbnailAt(job.config));
        logYtUsage({ kind: "thumbnail", units: YT_THUMBNAIL_UNITS, jobId: body.jobId });
        const result = await applyThumbnail(token, video.id, file, at).catch((e: Error) => ({
          ok: false,
          error: e.message,
        }));
        entry.thumbnailAt = at;
        entry.thumbnail = result.ok;
        entry.thumbnailError = result.ok ? undefined : result.error;
        entry.done = true;
      } catch (e) {
        entry.done = true;
        entry.error = errorMessage(e);
        // Remember the channel's cap so the next publish sheet can warn instead of failing blind.
        if (/uploadLimitExceeded|quotaExceeded/i.test(entry.error)) {
          logYtUsage({ kind: "refused", units: 0, jobId: body.jobId });
        }
        console.error("YouTube upload", body.jobId, e);
      }
    })();
  }),
);

// Downloads / offline library
app.get(
  "/api/library",
  handle(async (_req, res) => {
    if (!env.showDownloads) return notFound(res);
    const r = resolver();
    const [entries, surahs, names] = await Promise.all([cache.list(), r.getSurahs().catch(() => []), r.libraryNames()]);
    const groups = summarizeLibrary(entries, new Map(surahs.map((s) => [s.number, s.numberOfAyahs])), names);
    res.json({ groups, totalBytes: await cache.totalBytes(), downloads: downloads.list() });
  }),
);
app.post(
  "/api/library/remove",
  handle(async (req, res) => {
    if (!env.showDownloads) return notFound(res);
    const target = LibraryTargetSchema.parse(req.body);
    const doomed = (await cache.list()).filter((e) => entryMatches(e, target));
    for (const e of doomed) await cache.remove(e.key);
    if (target.type === "backgrounds" && target.id === "previews") mediaLibrary.forget();
    res.json({ removed: doomed.length });
  }),
);
app.post(
  "/api/library/clear",
  handle(async (_req, res) => {
    if (!env.showDownloads) return notFound(res);
    // Everything cached re-downloads on demand; QUL imports are the user's own files and stay.
    const doomed = (await cache.list()).filter((e) => !e.key.startsWith("qul:"));
    for (const e of doomed) await cache.remove(e.key);
    mediaLibrary.forget();
    res.json({ removed: doomed.length, importsKept: (await cache.list()).length });
  }),
);
app.post(
  "/api/library/downloads",
  handle(async (req, res) => {
    if (!env.showDownloads) return notFound(res);
    res.json(downloads.start(DownloadRequestSchema.parse(req.body)));
  }),
);
app.delete("/api/library/downloads/:id", (req, res) => {
  if (!env.showDownloads || !downloads.dismiss(req.params.id)) return notFound(res);
  res.json({ ok: true });
});
app.post(
  "/api/library/import",
  multer({ storage: multer.memoryStorage(), limits: { fileSize: 500 * 1024 * 1024 } }).single("file"),
  handle(async (req, res) => {
    if (!env.showDownloads) return notFound(res);
    if (!req.file) throw new Error("file required");
    res.json(await resolver().importQulFile(path.basename(req.file.originalname), req.file.buffer, "qul_import"));
  }),
);

// Recitation audio, served from the local cache (downloaded once). SSSAAA.mp3 is one ayah; SSSAAA-AAA.mp3 is a
// continuous cut of the surah recording, optionally narrowed to ?start=&end= ms within it (used by the ffmpeg mix).
app.get(
  "/media/audio/:reciter/:file",
  handle(async (req, res) => {
    const reciter = String(req.params.reciter);
    const m = String(req.params.file).match(/^(\d{3})(\d{3})(?:-(\d{3}))?\.mp3$/);
    if (!/^[\w.-]+$/.test(reciter) || !m) return notFound(res);
    const [surah, from, to] = [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : null];
    if (surah < 1 || surah > 114 || from < 1 || (to != null && to < from)) return notFound(res);
    let data: Buffer;
    if (to == null) data = (await resolver().getAudio(reciter, surah, from)).data;
    else {
      data = (await resolver().getAudioRun(reciter, surah, from, to)).data;
      const [start, end] = [req.query.start, req.query.end].map((v) => (typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : null));
      if (start != null || end != null) data = sliceMp3(data, start ?? 0, end ?? Infinity);
    }
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    sendRanged(req, res, data);
  }),
);

/** Browsers can only seek inside media when the server honours Range requests. */
function sendRanged(req: express.Request, res: express.Response, data: Buffer) {
  res.setHeader("Accept-Ranges", "bytes");
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (!range || (!range[1] && !range[2])) return void res.send(data);
  const size = data.length;
  let start = range[1] ? Number(range[1]) : size - Number(range[2]);
  let end = range[1] && range[2] ? Number(range[2]) : size - 1;
  start = Math.max(0, start);
  end = Math.min(end, size - 1);
  if (start > end || start >= size) {
    res.setHeader("Content-Range", `bytes */${size}`);
    return void res.status(416).end();
  }
  res.status(206);
  res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
  res.setHeader("Content-Length", String(end - start + 1));
  res.end(data.subarray(start, end + 1));
}

app.get(
  "/media/mushaf/:file",
  handle(async (req, res) => {
    const m = String(req.params.file).match(/^(\d{1,3})\.png$/);
    const page = Number(m?.[1]);
    if (!m || page < 1 || page > 604) return notFound(res);
    const { data } = await resolver().getMushafImage(page);
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.send(data);
  }),
);

app.get(
  "/media/mushaf/hd/:file",
  handle(async (req, res) => {
    const m = String(req.params.file).match(/^(\d{1,3})\.png$/);
    const page = Number(m?.[1]);
    if (!m || page < 1 || page > 604) return notFound(res);
    const { data } = await resolver().getMushafImage(page, true);
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.send(data);
  }),
);

// Background media — people are filtered by tags, URL slugs and a COCO-SSD person detector, and every
// people-free result is kept in the library so it is fetched and checked only once.
function stockKeys(body: unknown) {
  const bodyKeys = ((body as { keys?: ApiKeys } | undefined)?.keys ?? {}) as ApiKeys;
  const stored = env.storageMode === "db" ? store.getKeys() : {};
  return {
    pexels: bodyKeys.pexels || stored.pexels,
    unsplash: bodyKeys.unsplash || stored.unsplash,
    pixabay: bodyKeys.pixabay || stored.pixabay,
    freesound: bodyKeys.freesound || stored.freesound,
  };
}

const mediaKind = (v: unknown) => (v === "video" ? "video" : "image");

app.get(
  "/api/media/library",
  handle(async (req, res) => {
    res.json({ results: await mediaLibrary.list(mediaKind(req.query.kind)), detector: detectorStatus() });
  }),
);

app.post(
  "/api/media/more",
  handle(async (req, res) => {
    const more = await mediaLibrary.loadMore(mediaKind(req.body?.kind), stockKeys(req.body));
    res.json({ ...more, detector: detectorStatus() });
  }),
);

app.post(
  "/api/media/keep",
  handle(async (req, res) => {
    const seg = z.object({ type: z.enum(["image", "video"]), media: MediaRefSchema }).parse(req.body);
    res.json({ url: await mediaLibrary.keep(seg) });
  }),
);

const sendCachedMedia = (keyOf: (hash: string) => string) =>
  handle(async (req, res) => {
    const hash = String(req.params.hash);
    const entry = /^[a-f0-9]{20}$/.test(hash) ? await cache.get(keyOf(hash)) : null;
    if (!entry || !existsSync(entry.path)) return notFound(res);
    void cache.touch(entry.key);
    res.sendFile(path.resolve(entry.path), {
      headers: {
        "Content-Type": String(entry.meta?.contentType || "application/octet-stream"),
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
app.get(`${PREVIEW_ROUTE}/:hash`, sendCachedMedia(previewKey));
app.get(`${BACKGROUND_ROUTE}/:hash`, sendCachedMedia(backgroundKey));

app.post(
  "/api/media/search",
  handle(async (req, res) => {
    const query = String(req.body?.query ?? "nature landscape").slice(0, 100);
    const kind = mediaKind(req.body?.kind);
    const page = Math.min(50, Math.max(1, Math.floor(Number(req.body?.page) || 1)));
    const keys = stockKeys(req.body);
    if (!keys.pexels && !keys.unsplash && !keys.pixabay) throw new Error("Add at least one stock media API key in Settings");
    const found = await searchMedia(keys, query, kind, page);
    const { items: results, unchecked } = await mediaLibrary.admit(found.results, kind);
    res.json({ results, unchecked, page, hasMore: found.hasMore && page < 50, detector: detectorStatus(), ambience: BUNDLED_AMBIENCE });
  }),
);

app.post(
  "/api/media/unsplash-download",
  handle(async (req, res) => {
    const loc = String(req.body?.downloadLocation ?? "");
    const key = String(req.body?.accessKey || store.getKeys().unsplash || "");
    if (!loc || !key) throw new Error("downloadLocation and accessKey required");
    await trackUnsplashDownload(loc, key);
    res.json({ ok: true });
  }),
);

app.post(
  "/api/media/upload",
  upload.single("file"),
  handle(async (req, res) => {
    if (!req.file) throw new Error("A JPEG, PNG, WebP, GIF, MP4, WebM or MOV file is required");
    const isVideo = req.file.mimetype.startsWith("video/");
    if (!isVideo) {
      const verdict = await detectPeopleInImage(req.file.buffer);
      if (verdict.hasPerson) throw new Error("Upload rejected: people detected in this image");
    }
    const uploads = path.join(env.dataDir, "uploads");
    mkdirSync(uploads, { recursive: true });
    const stem = path.parse(req.file.originalname).name.replace(/[^\w-]+/g, "_").slice(0, 80);
    const name = `${Date.now()}-${stem}${UPLOAD_TYPES[req.file.mimetype]}`;
    writeFileSync(path.join(uploads, name), req.file.buffer);
    res.json({ provider: "upload", id: name, type: isVideo ? "video" : "image", url: `/uploads/${name}`, attribution: "User upload" });
  }),
);

mountMcp(app, {
  resolver,
  preview,
  createJob,
  getJob: (id) => queue.get(id),
  publicUrl: env.PUBLIC_URL,
});

app.use("/out", express.static(env.outDir));
app.use("/uploads", express.static(path.join(env.dataDir, "uploads"), { setHeaders: (res) => res.setHeader("X-Content-Type-Options", "nosniff") }));
app.use("/ambience", express.static(ambienceDir, { maxAge: "7d" }));
const fontsDir = path.resolve(__dirname, "../../../packages/templates/public/fonts");
if (existsSync(fontsDir)) app.use("/fonts", express.static(fontsDir, { maxAge: "30d" }));

const webDist = path.resolve(__dirname, "../../web/dist");
if (existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^(?!\/api\/|\/out\/|\/mcp|\/openapi|\/uploads|\/ambience|\/fonts|\/media\/).*/, (_req, res) => {
    res.sendFile(path.join(webDist, "index.html"));
  });
}

app.use("/api", (_req, res) => notFound(res));

app.listen(env.PORT, () => {
  console.log(`AutoAyah on http://localhost:${env.PORT} (${env.APP_MODE}) data=${env.dataDir}`);
  // Bundling the templates takes a while; doing it now keeps the first render from sitting at 0%.
  if (process.env.NODE_ENV === "production") {
    getServeUrl(templatesEntry).then(
      () => console.log("[render] templates bundled"),
      (e) => console.warn("[render] template bundle failed, will retry on first render:", (e as Error).message),
    );
  }
});
