import { useCallback, useSyncExternalStore } from "react";
import { api } from "./api";

export type YoutubeUploadState = {
  progress: number;
  done: boolean;
  url?: string;
  error?: string;
  /** `false` once the video is up but YouTube kept the automatic thumbnail; the reason is in `thumbnailError`. */
  thumbnail?: boolean;
  thumbnailError?: string;
  /** The frame used, so a repair re-sends the exact same image. */
  thumbnailAt?: number;
};

/**
 * YouTube uploads run in the background, away from any page: this module owns their state so the progress
 * survives navigation, and a fresh page can pick up uploads already running (or started before a reload)
 * from the server's own progress map.
 */
const states = new Map<string, YoutubeUploadState>();
/** Consecutive polls in which a local upload was absent from the server's map — a restart loses the job. */
const missing = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
let poller: ReturnType<typeof setInterval> | undefined;
let syncing: Promise<void> | undefined;
let lastSync = 0;

const emit = () => {
  version++;
  for (const listener of listeners) listener();
};

/** A finished attempt is final; while one runs, only the progress moves. */
const merge = (id: string, state: YoutubeUploadState) => {
  const prev = states.get(id);
  if (prev?.done) return;
  const same =
    prev?.progress === state.progress &&
    prev.done === state.done &&
    prev.url === state.url &&
    prev.error === state.error &&
    prev.thumbnail === state.thumbnail &&
    prev.thumbnailError === state.thumbnailError &&
    prev.thumbnailAt === state.thumbnailAt;
  if (same) return;
  states.set(id, state);
  emit();
};

const watch = (uploads: Record<string, YoutubeUploadState>) => {
  for (const [id, state] of Object.entries(uploads)) {
    missing.delete(id);
    merge(id, state);
  }
  // A job the server has never heard of (or lost to a restart) would otherwise poll forever.
  for (const [id, state] of states) {
    if (state.done) continue;
    const count = (missing.get(id) ?? 0) + 1;
    missing.set(id, count);
    if (count >= 15) {
      missing.delete(id);
      merge(id, { progress: 0, done: true, error: "The server restarted before this upload finished — publish again." });
    }
  }
  // A just-started upload may not be in the server's map on the very first poll; keep asking until either
  // the server or the local state says it is finished.
  const running = Object.values(uploads).some((state) => !state.done) || [...states.values()].some((state) => !state.done);
  if (running) {
    if (!poller) poller = setInterval(poll, 1000);
  } else if (poller) {
    clearInterval(poller);
    poller = undefined;
  }
};

const poll = () =>
  void api
    .youtubeProgress()
    .then((res) => watch(res.uploads))
    .catch(() => undefined);

/** Reads the server's progress map once per page, so its running uploads appear here too. */
export const syncUploads = () => {
  if (syncing || Date.now() - lastSync < 2000) return;
  lastSync = Date.now();
  syncing = api
    .youtubeProgress()
    .then((res) => watch(res.uploads))
    .catch(() => undefined)
    .finally(() => {
      syncing = undefined;
    });
};

/** Starts publishing in the background: the upload runs to completion even if the page changes. */
export function startUpload(
  jobId: string,
  body: {
    title: string;
    description?: string;
    tags?: string[];
    privacyStatus: "private" | "unlisted" | "public";
    /** The frame the sheet showed; the server sends that exact image as the thumbnail. */
    thumbnailAt?: number;
  },
): void {
  if (states.get(jobId) && !states.get(jobId)!.done) return; // one attempt per video at a time
  states.set(jobId, { progress: 0, done: false });
  emit();
  if (!poller) poller = setInterval(poll, 1000);
  // The request only starts the work; the upload's outcome arrives through the progress map. If the request
  // itself dies (a reload, a sleeping laptop, a proxy cutting the connection) the server may still be
  // uploading, so only a job the server has never heard of is a real failure.
  void api.youtubeUpload({ jobId, ...body }).catch(async (e: Error) => {
    const res = await api.youtubeProgress().catch(() => undefined);
    if (!res?.uploads?.[jobId]) merge(jobId, { progress: 0, done: true, error: e.message });
  });
}

/** Records that a published video's thumbnail was re-applied, so the row stops warning about it. */
export function noteThumbnailFixed(jobId: string): void {
  const prev = states.get(jobId);
  if (!prev?.done) return;
  states.set(jobId, { ...prev, thumbnail: true, thumbnailError: undefined });
  emit();
}

/** The publish state of one video, shared by every page the video appears on. */
export function useUploadState(jobId: string | null | undefined): YoutubeUploadState | undefined {
  const subscribe = useCallback((cb: () => void) => {
    listeners.add(cb);
    syncUploads();
    return () => listeners.delete(cb);
  }, []);
  const snapshot = useCallback(() => version, []);
  useSyncExternalStore(subscribe, snapshot);
  return jobId ? states.get(jobId) : undefined;
}
