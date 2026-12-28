import { createContext, useContext } from "react";
import { useStore, type StoreApi } from "zustand";
import { createStore } from "zustand/vanilla";
import {
  VideoConfigSchema,
  canUseMode,
  spansSurahs,
  stableStringify,
  withPreset,
  type AppConfig,
  type PresetSettings,
  type Project,
  type VideoConfig,
} from "@autoayah/core";

/** `surah` and `reciter` are placeholders until the user picks them (see `missing`). */
const defaultConfig = VideoConfigSchema.parse({
  surah: 1,
  from: 1,
  to: 1,
  reciter: "qdc-7",
  mode: "mushafPage",
  aspectRatio: "9:16",
});

export type Missing = { surah: boolean; reciter: boolean };

export type Panel = "ayat" | "recitation" | "look" | "background" | "presets";

type Start = Pick<State, "config" | "missing">;

/** The saved project the editor is working on. `saved` is its config as stored, to tell whether there are unsaved changes. */
export type OpenProject = { id: string; title: string | null; saved: VideoConfig };

type State = {
  config: VideoConfig;
  /** Message from the last rejected edit (the config keeps its previous valid value). */
  configError?: string;
  /** Choices the user hasn't made yet: the surah gates the view, the reciter gates playing and rendering. */
  missing: Missing;
  project?: OpenProject;
  /** What the editor opened with; only changes from it count as work. */
  start: Start;
  appConfig?: AppConfig;
  theme: "dark" | "light";
  lang: "en" | "ar";
  /** Raised whenever another video replaces the one open, so a pending undo knows the video changed. */
  videoKey: number;
  /** `ayahKey(surah, ayah)` of the ayah picked on the timeline. */
  selectedAyah?: string;
  panel: Panel;
  /** Returns false (and sets `configError`) when the result is not a valid config. */
  setConfig: (patch: Partial<VideoConfig>) => boolean;
  /** Like `setConfig`, but the patch is computed from the config at the time of the call, so late async results do not overwrite newer edits. */
  updateConfig: (fn: (c: VideoConfig) => Partial<VideoConfig>) => boolean;
  setNested: <K extends keyof VideoConfig>(key: K, value: VideoConfig[K]) => void;
  setPanel: (p: Panel) => void;
  setTheme: (t: "dark" | "light") => void;
  setLang: (l: "en" | "ar") => void;
  setAppConfig: (c: AppConfig) => void;
  setProject: (project?: OpenProject) => void;
  /** Replaces the whole config with the project's. Returns false (and sets `configError`) when it is not valid. */
  openProject: (p: Project) => boolean;
  /** Puts a preset on the current video. Returns false (and sets `configError`) when it does not fit. */
  applyPreset: (settings: PresetSettings) => boolean;
  /** Starts a fresh video, optionally from a preset. */
  newVideo: (settings?: PresetSettings) => void;
  restore: (snapshot: Snapshot) => void;
  setSelectedAyah: (key?: string) => void;
};

export type EditorState = State;

export type Snapshot = Pick<State, "config" | "missing" | "project" | "start">;

export const takeSnapshot = (s: State): Snapshot => ({ config: s.config, missing: s.missing, project: s.project, start: s.start });

const plain = (c: VideoConfig) => stableStringify(JSON.parse(JSON.stringify(c)));
export const isDirty = (s: Pick<Snapshot, "config" | "project">) => s.project !== undefined && plain(s.project.saved) !== plain(s.config);
/** Work that would be lost if the editor were replaced. */
export const hasUnsavedWork = (s: Snapshot) =>
  s.project
    ? isDirty(s)
    : s.missing.surah !== s.start.missing.surah || s.missing.reciter !== s.start.missing.reciter || plain(s.config) !== plain(s.start.config);

/** Keep the ayah range valid while the user types: from ≤ to (within one surah), both ≥ 1. */
function normalize(prev: VideoConfig, next: VideoConfig): VideoConfig {
  const from = Math.max(1, Math.floor(Number(next.from) || 1));
  let to = Math.max(1, Math.floor(Number(next.to) || from));
  if (spansSurahs(next)) return { ...next, from, to };
  if (next.from !== prev.from && to < from) to = from;
  return { ...next, from: Math.min(from, to), to };
}

/** A patch value of undefined removes the key, so an optional field is absent rather than undefined (the hash stays stable). */
const withoutUndefined = (c: VideoConfig): VideoConfig =>
  Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) as VideoConfig;

const issueText = (error: { issues: { path: PropertyKey[]; message: string }[] }) =>
  error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");

function apply(s: State, next: VideoConfig, patch: Partial<VideoConfig> = {}): Partial<State> {
  const parsed = VideoConfigSchema.safeParse(normalize(s.config, next));
  if (!parsed.success) return { configError: issueText(parsed.error) };
  const missing = { surah: s.missing.surah && !("surah" in patch), reciter: s.missing.reciter && !("reciter" in patch) };
  const c = parsed.data;
  const sameRange = c.surah === s.config.surah && c.from === s.config.from && c.to === s.config.to && c.toSurah === s.config.toSurah;
  return { config: c, configError: undefined, missing, ...(sameRange ? {} : { selectedAyah: undefined }) };
}

const stored = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  const v = localStorage.getItem(key) as T | null;
  return v && allowed.includes(v) ? v : fallback;
};

/** A fresh editor. The automation page keeps its template in its own store so it never touches the open project. */
export function createEditorStore(initial?: Partial<Snapshot>): StoreApi<State> {
  return createStore<State>((set, get) => ({
    config: initial?.config ?? defaultConfig,
    missing: initial?.missing ?? { surah: true, reciter: true },
    project: initial?.project,
    start: initial?.start ?? { config: defaultConfig, missing: { surah: true, reciter: true } },
    theme: stored("aa-theme", ["dark", "light"] as const, "dark"),
    lang: stored("aa-lang", ["en", "ar"] as const, "ar"),
    panel: "ayat",
    videoKey: 0,
    setConfig: (patch) => {
      set((s) => apply(s, withoutUndefined({ ...s.config, ...patch }), patch));
      return !get().configError;
    },
    updateConfig: (fn) => {
      set((s) => {
        const patch = fn(s.config);
        return apply(s, withoutUndefined({ ...s.config, ...patch }), patch);
      });
      return !get().configError;
    },
    setNested: (key, value) => set((s) => apply(s, { ...s.config, [key]: value })),
    setPanel: (panel) => set({ panel }),
    setTheme: (theme) => {
      localStorage.setItem("aa-theme", theme);
      document.documentElement.dataset.theme = theme;
      set({ theme });
    },
    setLang: (lang) => {
      localStorage.setItem("aa-lang", lang);
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
      set({ lang });
    },
    setAppConfig: (appConfig) =>
      set((s) => {
        if (canUseMode(s.config.mode, appConfig.capabilities)) return { appConfig };
        const config: VideoConfig = { ...s.config, mode: "ayah" };
        const untouched = !s.project && !hasUnsavedWork(s);
        return { appConfig, config, ...(untouched ? { start: { config, missing: s.missing } } : {}) };
      }),
    setProject: (project) => set({ project }),
    openProject: (p) => {
      const read = VideoConfigSchema.safeParse(p.config);
      const parsed = read.success ? VideoConfigSchema.safeParse(normalize(read.data, read.data)) : read;
      if (!parsed.success) {
        set({ configError: issueText(parsed.error) });
        return false;
      }
      set((s) => ({
        config: parsed.data,
        configError: undefined,
        missing: { surah: false, reciter: false },
        project: { id: p.id, title: p.title ?? null, saved: parsed.data },
        selectedAyah: undefined,
        videoKey: s.videoKey + 1,
      }));
      return true;
    },
    applyPreset: (settings) => {
      const patch: Partial<VideoConfig> = settings.reciter ? { reciter: settings.reciter } : {};
      set((s) => {
        const next = withPreset(s.config, settings);
        const caps = editorStore.getState().appConfig?.capabilities;
        return apply(s, caps && !canUseMode(next.mode, caps) ? { ...next, mode: "ayah" } : next, patch);
      });
      return !get().configError;
    },
    newVideo: (settings) => {
      set((s) => ({
        config: defaultConfig,
        missing: { surah: true, reciter: true },
        project: undefined,
        panel: "ayat",
        selectedAyah: undefined,
        configError: undefined,
        videoKey: s.videoKey + 1,
      }));
      if (settings) get().applyPreset(settings);
      set((s) => ({ start: { config: s.config, missing: s.missing } }));
    },
    restore: (snapshot) =>
      set((s) => ({
        config: snapshot.config,
        missing: snapshot.missing,
        project: snapshot.project,
        start: snapshot.start,
        selectedAyah: undefined,
        configError: undefined,
        videoKey: s.videoKey + 1,
      })),
    setSelectedAyah: (selectedAyah) => set({ selectedAyah }),
  }));
}

const DRAFT_KEY = "aa-draft";

type StoredDraft = {
  config?: unknown;
  missing?: { surah?: unknown; reciter?: unknown };
  project?: { id?: unknown; title?: unknown; saved?: unknown } | null;
  start?: { config?: unknown; missing?: { surah?: unknown; reciter?: unknown } };
};

/** This tab's own copy is read first, so two tabs stay apart on refresh; a new tab falls back to the last draft. */
function loadDraft(): Partial<Snapshot> | undefined {
  return readDraft("sessionStorage") ?? readDraft("localStorage");
}

/** Returns undefined when there is no usable draft in the given storage. */
function readDraft(name: "sessionStorage" | "localStorage"): Partial<Snapshot> | undefined {
  try {
    const raw = window[name].getItem(DRAFT_KEY);
    if (!raw) return undefined;
    const draft = JSON.parse(raw) as StoredDraft | null;
    const config = VideoConfigSchema.safeParse(draft?.config);
    if (!config.success) return undefined;
    const missing = { surah: Boolean(draft?.missing?.surah), reciter: Boolean(draft?.missing?.reciter) };
    const p = draft?.project;
    let project: OpenProject | undefined;
    if (p && typeof p.id === "string") {
      const saved = VideoConfigSchema.safeParse(p.saved);
      if (saved.success) project = { id: p.id, title: typeof p.title === "string" ? p.title : null, saved: saved.data };
    }
    const startConfig = VideoConfigSchema.safeParse(draft?.start?.config);
    const start = startConfig.success
      ? { config: startConfig.data, missing: { surah: Boolean(draft?.start?.missing?.surah), reciter: Boolean(draft?.start?.missing?.reciter) } }
      : undefined;
    return { config: config.data, missing, project, start };
  } catch {
    return undefined;
  }
}

/**
 * Writes the draft 300 ms after a change, and at once when the page is hidden with a write pending.
 * An untouched editor removes the draft instead, so the default preset applies on the next open.
 * The shared copy is removed only when it is the one this tab read or wrote, not another tab's newer work.
 */
function keepDraft(store: StoreApi<State>) {
  const readShared = () => {
    try {
      return window.localStorage.getItem(DRAFT_KEY);
    } catch {
      return null;
    }
  };
  let shared = readShared();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const write = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    const state = store.getState();
    const untouched = !state.project && !hasUnsavedWork(takeSnapshot(state));
    const json = JSON.stringify(takeSnapshot(state));
    for (const name of ["sessionStorage", "localStorage"] as const) {
      try {
        if (!untouched) window[name].setItem(DRAFT_KEY, json);
        else if (name === "sessionStorage" || readShared() === shared) window[name].removeItem(DRAFT_KEY);
      } catch {
        /* Storage full or blocked: the editor still works, only the refresh copy is lost. */
      }
    }
    if (!untouched) shared = json;
  };
  store.subscribe((s, prev) => {
    if (s.config === prev.config && s.missing === prev.missing && s.project === prev.project) return;
    clearTimeout(timer);
    timer = setTimeout(write, 300);
  });
  window.addEventListener("pagehide", write);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) write();
  });
}

const draft = loadDraft();
export const hadDraft = draft !== undefined;
export const editorStore = createEditorStore(draft);
keepDraft(editorStore);

/** When set, `useEditor` reads the video from this store. Theme, language and app config stay on the global store. */
export const EditorStoreContext = createContext<StoreApi<State> | null>(null);

export function useEditor(): State {
  const scoped = useContext(EditorStoreContext);
  const local = useStore(scoped ?? editorStore);
  const global = useStore(editorStore);
  if (!scoped) return local;
  return {
    ...local,
    theme: global.theme,
    setTheme: global.setTheme,
    lang: global.lang,
    setLang: global.setLang,
    appConfig: global.appConfig,
    setAppConfig: global.setAppConfig,
  };
}
