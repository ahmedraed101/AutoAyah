import type {
  AppConfig,
  Job,
  JobStatus,
  MediaRef,
  PlatformId,
  Preset,
  PresetSettings,
  Project,
  QuranDivisions,
  Series,
  SeriesInput,
  SeriesUnitView,
  UnitSelect,
  Upload,
  VideoConfig,
} from "@autoayah/core";
import type { CompositionProps } from "@autoayah/templates";

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const isForm = init?.body instanceof FormData;
  const res = await fetch(url, {
    ...init,
    headers: isForm ? init?.headers : { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    credentials: "include",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? res.statusText);
  return body as T;
}

export type MediaResult = MediaRef & { type: "image" | "video"; checked?: boolean };
export type SavedMedia = MediaResult & { favourite: boolean };
export type PreviewResult = CompositionProps & { warnings: string[] };

export type LibraryType = "recitation" | "mushaf" | "tafsir" | "translation" | "text" | "backgrounds" | "imports" | "app";
export type LibraryGroup = {
  type: LibraryType;
  id: string;
  name: string;
  nameAr?: string;
  language?: string;
  bytes: number;
  files: number;
  surahs: { surah: number; have: number; total: number; bytes: number }[];
  pages: number[];
};
export type DownloadRequest = { type: "recitation" | "mushaf" | "tafsir" | "translation"; id?: string; surahFrom: number; surahTo: number };

export type StorageInfo = {
  renders: number;
  renderBytes: number;
  projects: number;
  presets: number;
  series: number;
  cacheEntries: number;
  cacheBytes: number;
};
export type DownloadTask = DownloadRequest & {
  taskId: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  done: number;
  total: number;
  failed: number;
  error?: string;
};

/** The media as the server stores it: without the keys that belong to the request or the library. */
const bareMedia = (m: MediaResult) => {
  const { type: _type, checked: _checked, favourite: _favourite, ...rest } = m as MediaResult & { favourite?: boolean };
  return rest;
};

export const api = {
  config: () => json<AppConfig>("/api/config"),
  surahs: () => json<{ number: number; name: string; englishName: string; numberOfAyahs: number }[]>("/api/surahs"),
  divisions: () => json<QuranDivisions>("/api/divisions"),
  reciters: () => json<{ id: string; name: string; nameAr?: string; hasWordTimings: boolean }[]>("/api/reciters"),
  tafsirs: () => json<{ id: string; name: string; language: string }[]>("/api/tafsirs"),
  translations: () => json<{ id: string; name: string; language: string }[]>("/api/translations"),
  preview: (config: VideoConfig, signal?: AbortSignal) =>
    json<PreviewResult>("/api/preview", { method: "POST", body: JSON.stringify(config), signal }),
  /** Text and pages only, no recitation: fast enough to follow every edit. */
  draft: (config: VideoConfig, signal?: AbortSignal) =>
    json<PreviewResult>("/api/preview?draft=1", { method: "POST", body: JSON.stringify(config), signal }),
  createJob: (config: VideoConfig) => json<Job>("/api/jobs", { method: "POST", body: JSON.stringify(config) }),
  /** Newest first. `limit` is needed to see past the 50 most recent; `status: "active"` is the cheap progress poll. */
  jobs: (query: { limit?: number; status?: JobStatus | "active" } = {}) => {
    const params = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]));
    return json<Job[]>(`/api/jobs${params.toString() ? `?${params}` : ""}`);
  },
  job: (id: string) => json<Job>(`/api/jobs/${id}`),
  cancelJob: (id: string) => json<Job>(`/api/jobs/${id}/cancel`, { method: "POST" }),
  retryJob: (id: string) => json<Job>(`/api/jobs/${id}/retry`, { method: "POST" }),
  deleteJob: (id: string) => json<{ ok: boolean }>(`/api/jobs/${id}`, { method: "DELETE" }),
  listProjects: () => json<Project[]>("/api/projects"),
  saveProject: (p: { id?: string; title?: string | null; config: VideoConfig }) =>
    json<Project>("/api/projects", { method: "POST", body: JSON.stringify(p) }),
  putProject: (project: Project) =>
    json<Project>(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PUT", body: JSON.stringify(project) }),
  renameProject: (id: string, title: string | null) =>
    json<Project>(`/api/projects/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ title }) }),
  deleteProject: (id: string) => json<{ ok: boolean }>(`/api/projects/${id}`, { method: "DELETE" }),
  listPresets: () => json<Preset[]>("/api/presets"),
  createPreset: (body: { name: string; settings: PresetSettings; isDefault?: boolean }) =>
    json<Preset>("/api/presets", { method: "POST", body: JSON.stringify(body) }),
  putPreset: (preset: Preset) =>
    json<Preset>(`/api/presets/${encodeURIComponent(preset.id)}`, { method: "PUT", body: JSON.stringify(preset) }),
  deletePreset: (id: string) => json<{ ok: boolean }>(`/api/presets/${encodeURIComponent(id)}`, { method: "DELETE" }),
  keysStatus: () => json<Record<string, boolean | string>>("/api/keys"),
  saveKeys: (keys: Record<string, string | null>) => json<{ ok: boolean }>("/api/keys", { method: "PUT", body: JSON.stringify(keys) }),
  testQf: (keys: { qfClientId?: string; qfClientSecret?: string }) =>
    json<{ ok: boolean; message: string }>("/api/qf/test", { method: "POST", body: JSON.stringify(keys) }),
  library: () => json<{ groups: LibraryGroup[]; totalBytes: number; downloads: DownloadTask[] }>("/api/library"),
  removeLibrary: (target: { type: LibraryType; id: string; surah?: number }) =>
    json<{ removed: number }>("/api/library/remove", { method: "POST", body: JSON.stringify(target) }),
  startDownload: (req: DownloadRequest) => json<DownloadTask>("/api/library/downloads", { method: "POST", body: JSON.stringify(req) }),
  dismissDownload: (taskId: string) => json<{ ok: boolean }>(`/api/library/downloads/${taskId}`, { method: "DELETE" }),
  importLibrary: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return json<{ key: string }>("/api/library/import", { method: "POST", body: fd });
  },
  searchMedia: (body: { query: string; kind: "image" | "video"; page?: number; portrait?: boolean; keys?: Record<string, string | undefined> }) =>
    json<{ results: MediaResult[]; unchecked: number; page: number; hasMore: boolean; detector: { ready: boolean; error: string | null } }>("/api/media/search", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  mediaLibrary: (kind: "image" | "video") =>
    json<{ results: MediaResult[]; detector: { ready: boolean; error: string | null } }>(`/api/media/library?kind=${kind}`),
  moreMedia: (body: { kind: "image" | "video"; keys?: Record<string, string | undefined> }) =>
    json<{ added: MediaResult[]; unchecked: number; limited: string[]; exhausted: boolean }>("/api/media/more", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  keepMedia: (body: { type: "image" | "video"; media: MediaResult }) =>
    json<{ url: string }>("/api/media/keep", { method: "POST", body: JSON.stringify({ type: body.type, media: { ...body.media, checked: undefined } }) }),
  savedMedia: (kind: "image" | "video") => json<{ favourites: SavedMedia[]; recent: SavedMedia[] }>(`/api/media/saved?kind=${kind}`),
  markMediaUsed: (body: { type: "image" | "video"; media: MediaResult }) =>
    json<{ ok: boolean }>("/api/media/used", { method: "POST", body: JSON.stringify({ type: body.type, media: bareMedia(body.media) }) }),
  favouriteMedia: (body: { type: "image" | "video"; media: MediaResult; on: boolean }) =>
    json<{ ok: boolean }>("/api/media/favourite", {
      method: "POST",
      body: JSON.stringify({ type: body.type, media: bareMedia(body.media), on: body.on }),
    }),
  uploadMedia: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return json<MediaResult>("/api/media/upload", { method: "POST", body: fd });
  },
  trackUnsplash: (downloadLocation: string, accessKey?: string) =>
    json<{ ok: boolean }>("/api/media/unsplash-download", { method: "POST", body: JSON.stringify({ downloadLocation, accessKey }) }),
  authStatus: () => json<{ required: boolean; authenticated: boolean }>("/api/auth/status"),
  login: (password: string) => json<{ ok: boolean }>("/api/auth/login", { method: "POST", body: JSON.stringify({ password }) }),
  series: () => json<Series[]>("/api/series"),
  seriesOne: (id: string) => json<Series>(`/api/series/${id}`),
  createSeries: (body: SeriesInput) => json<Series>("/api/series", { method: "POST", body: JSON.stringify(body) }),
  updateSeries: (id: string, body: SeriesInput) => json<Series>(`/api/series/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteSeries: (id: string) => json<{ ok: boolean }>(`/api/series/${id}`, { method: "DELETE" }),
  seriesUnits: (id: string) => json<{ units: SeriesUnitView[] }>(`/api/series/${id}/units`),
  runSeries: (id: string, body: { select: UnitSelect; regenerate?: boolean }) =>
    json<{ queued: number; skipped: number; unchanged: number; failed: number; errors: string[] }>(`/api/series/${id}/run`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  stopSeries: (id: string) => json<{ cancelled: number }>(`/api/series/${id}/stop`, { method: "POST" }),
  setUpload: (body: { jobId: string; platform: PlatformId; url?: string | null }) =>
    json<Upload>("/api/uploads", { method: "PUT", body: JSON.stringify(body) }),
  clearUpload: (jobId: string, platform: PlatformId) => json<{ ok: boolean }>(`/api/uploads/${jobId}/${platform}`, { method: "DELETE" }),
  published: () => json<{ items: { job: Job; uploads: Upload[] }[] }>("/api/published"),
  youtubeDisconnect: () => json<{ ok: boolean }>("/api/youtube/token", { method: "DELETE" }),
  /** Starts the upload and answers at once; the outcome arrives through `youtubeProgress`. */
  youtubeUpload: (body: {
    jobId: string;
    title: string;
    description?: string;
    tags?: string[];
    privacyStatus: "private" | "unlisted" | "public";
    thumbnailAt?: number;
  }) =>
    json<{ started: boolean; jobId: string }>("/api/youtube/upload", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  /** The frame the sheet should start on (the first ayah) and the video's length, both from its own timeline. */
  youtubeThumbnailTime: (jobId: string) => json<{ at: number; duration: number }>(`/api/youtube/thumbnail/${jobId}/time`),
  /** Re-applies the thumbnail of a video already on the channel — no second upload. */
  youtubeSetThumbnail: (body: { jobId: string; at?: number }) =>
    json<{ ok: boolean; videoId: string; at: number }>("/api/youtube/thumbnail", { method: "POST", body: JSON.stringify(body) }),
  youtubeProgress: () =>
    json<{
      uploads: Record<
        string,
        { progress: number; done: boolean; url?: string; error?: string; thumbnail?: boolean; thumbnailError?: string; thumbnailAt?: number }
      >;
    }>("/api/youtube/progress"),
  /** This server's own estimate of today's YouTube quota spend (10,000 units/day; 1,600 per upload). */
  youtubeQuota: () =>
    json<{
      enabled: boolean;
      todayUnits: number;
      todayUploads: number;
      uploadsLeft: number;
      last24hUploads: number;
      resetsAt: string;
      limitHitAt?: string;
    }>("/api/youtube/quota"),
  storage: () => json<StorageInfo>("/api/storage"),
  clearRenders: () => json<{ removed: number }>("/api/jobs/clear", { method: "POST", body: JSON.stringify({}) }),
  clearProjects: () => json<{ removed: number }>("/api/projects/clear", { method: "POST", body: JSON.stringify({}) }),
  clearPresets: () => json<{ removed: number }>("/api/presets/clear", { method: "POST", body: JSON.stringify({}) }),
  clearSeries: () => json<{ removed: number }>("/api/series/clear", { method: "POST", body: JSON.stringify({}) }),
  clearLibrary: () => json<{ removed: number; importsKept: number }>("/api/library/clear", { method: "POST", body: JSON.stringify({}) }),
};

/** The thumbnail image itself, for an `<img src>`: the very frame the upload will send. */
export const thumbnailUrl = (jobId: string, at?: number) =>
  `/api/youtube/thumbnail/${encodeURIComponent(jobId)}${at == null ? "" : `?at=${at.toFixed(3)}`}`;
