import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { presetSettings, VideoConfigSchema, type AppConfig, type Project } from "@autoayah/core";
import { insertBackground, removeBackground } from "./backgroundList";

const DRAFT = "aa-draft";

class MemoryStorage {
  private items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  const win = { localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage(), addEventListener: vi.fn() };
  vi.stubGlobal("window", win);
  vi.stubGlobal("localStorage", win.localStorage);
  vi.stubGlobal("sessionStorage", win.sessionStorage);
  vi.stubGlobal("document", { hidden: false, documentElement: { dataset: {} }, addEventListener: vi.fn() });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Imports the store fresh, as opening the app does. The draft is written 300 ms after a change, so settle first. */
async function openApp() {
  vi.resetModules();
  return import("./store");
}

const settle = () => vi.advanceTimersByTime(300);

const config = (overrides: Record<string, unknown> = {}) =>
  VideoConfigSchema.parse({ surah: 2, from: 1, to: 3, reciter: "qdc-7", mode: "ayah", aspectRatio: "9:16", ...overrides });

const noMushafAppConfig: AppConfig = {
  appMode: "self_hosted",
  storageMode: "db",
  showDownloads: false,
  hasPassword: false,
  qfConnected: false,
  youtubeConnected: false,
  publicUrl: "",
  capabilities: { wordTimings: false, mushafLayout: false, fullTafsirCatalog: false, translations: false },
};

describe("unsaved work", () => {
  it("a fresh editor has no unsaved work", async () => {
    const { editorStore, hasUnsavedWork, takeSnapshot } = await openApp();
    expect(hasUnsavedWork(takeSnapshot(editorStore.getState()))).toBe(false);
  });

  it("picking only a reciter counts, even the placeholder one", async () => {
    const { editorStore, hasUnsavedWork, takeSnapshot } = await openApp();
    editorStore.getState().setConfig({ reciter: "qdc-7" });
    expect(hasUnsavedWork(takeSnapshot(editorStore.getState()))).toBe(true);
  });

  it("changing only a style counts", async () => {
    const { editorStore, hasUnsavedWork, takeSnapshot } = await openApp();
    editorStore.getState().setConfig({ aspectRatio: "16:9" });
    expect(hasUnsavedWork(takeSnapshot(editorStore.getState()))).toBe(true);
  });

  it("newVideo(settings) is not work, but changing something after it is", async () => {
    const { editorStore, hasUnsavedWork, takeSnapshot } = await openApp();
    editorStore.getState().newVideo(presetSettings(config({ aspectRatio: "16:9" })));
    expect(hasUnsavedWork(takeSnapshot(editorStore.getState()))).toBe(false);
    editorStore.getState().setConfig({ aspectRatio: "9:16" });
    expect(hasUnsavedWork(takeSnapshot(editorStore.getState()))).toBe(true);
  });

  it("a mode fallback in setAppConfig is not work and writes no draft", async () => {
    const { editorStore, hasUnsavedWork, takeSnapshot } = await openApp();
    editorStore.getState().setAppConfig(noMushafAppConfig);
    expect(editorStore.getState().config.mode).toBe("ayah");
    expect(hasUnsavedWork(takeSnapshot(editorStore.getState()))).toBe(false);
    settle();
    expect(localStorage.getItem(DRAFT)).toBeNull();
  });
});

describe("drafts", () => {
  it("an untouched editor leaves no draft, and the next open is not a draft", async () => {
    const { editorStore } = await openApp();
    editorStore.getState().setConfig({ from: 1 });
    settle();
    expect(localStorage.getItem(DRAFT)).toBeNull();
    expect(sessionStorage.getItem(DRAFT)).toBeNull();
    const reopened = await openApp();
    expect(reopened.hadDraft).toBe(false);
  });

  it("an editor after newVideo(preset) also leaves no draft", async () => {
    const { editorStore } = await openApp();
    editorStore.getState().newVideo(presetSettings(config({ aspectRatio: "16:9" })));
    settle();
    expect(localStorage.getItem(DRAFT)).toBeNull();
    const reopened = await openApp();
    expect(reopened.hadDraft).toBe(false);
  });

  it("real work is stored and restored on reopen, with its start", async () => {
    const { editorStore } = await openApp();
    editorStore.getState().setConfig({ aspectRatio: "16:9" });
    settle();
    const reopened = await openApp();
    expect(reopened.hadDraft).toBe(true);
    const state = reopened.editorStore.getState();
    expect(state.config.aspectRatio).toBe("16:9");
    expect(state.start.config.aspectRatio).toBe("9:16");
    expect(reopened.hasUnsavedWork(reopened.takeSnapshot(state))).toBe(true);
  });

  it("starting over removes this tab's draft but not another tab's newer one", async () => {
    const { editorStore } = await openApp();
    editorStore.getState().setConfig({ aspectRatio: "16:9" });
    settle();
    editorStore.getState().newVideo();
    settle();
    expect(localStorage.getItem(DRAFT)).toBeNull();

    editorStore.getState().setConfig({ aspectRatio: "16:9" });
    settle();
    localStorage.setItem(DRAFT, "from another tab");
    editorStore.getState().newVideo();
    settle();
    expect(sessionStorage.getItem(DRAFT)).toBeNull();
    expect(localStorage.getItem(DRAFT)).toBe("from another tab");
  });

  it("a clean open project is kept in the draft", async () => {
    const { editorStore } = await openApp();
    const now = new Date().toISOString();
    const project: Project = { id: "p1", name: "Saved", title: "Saved", createdAt: now, updatedAt: now, config: config() };
    editorStore.getState().openProject(project);
    settle();
    const reopened = await openApp();
    expect(reopened.hadDraft).toBe(true);
    expect(reopened.editorStore.getState().project?.id).toBe("p1");
  });

  it("restore brings the start back", async () => {
    const { editorStore, takeSnapshot } = await openApp();
    editorStore.getState().newVideo(presetSettings(config({ aspectRatio: "16:9" })));
    const snapshot = takeSnapshot(editorStore.getState());
    editorStore.getState().newVideo();
    expect(editorStore.getState().start.config.aspectRatio).toBe("9:16");
    editorStore.getState().restore(snapshot);
    expect(editorStore.getState().start.config.aspectRatio).toBe("16:9");
  });

  it("a corrupt draft is ignored", async () => {
    localStorage.setItem(DRAFT, "{not json");
    sessionStorage.setItem(DRAFT, JSON.stringify({ config: { surah: "x" } }));
    const { hadDraft, editorStore, hasUnsavedWork, takeSnapshot } = await openApp();
    expect(hadDraft).toBe(false);
    expect(editorStore.getState().config.aspectRatio).toBe("9:16");
    expect(hasUnsavedWork(takeSnapshot(editorStore.getState()))).toBe(false);
  });
});

describe("optional config fields", () => {
  it("setConfig with undefined removes the key instead of storing it", async () => {
    const { editorStore } = await openApp();
    editorStore.getState().setConfig({ phrases: { "1:1": { words: [2] } } });
    expect(editorStore.getState().config.phrases).toEqual({ "1:1": { words: [2] } });
    editorStore.getState().setConfig({ phrases: undefined });
    expect("phrases" in editorStore.getState().config).toBe(false);
  });

  it("updateConfig computes the patch from the current config, and undefined removes the key", async () => {
    const { editorStore } = await openApp();
    editorStore.getState().setConfig({ backgrounds: [{ type: "color", fromAyah: 1, toAyah: 3, color: "#000" }] });
    const added = { type: "color" as const, fromAyah: 1, toAyah: 3, color: "#fff" };
    expect(editorStore.getState().updateConfig((c) => ({ backgrounds: [...c.backgrounds, added] }))).toBe(true);
    expect(editorStore.getState().config.backgrounds).toHaveLength(2);
    editorStore.getState().updateConfig(() => ({ phrases: { "1:1": { words: [2] } } }));
    editorStore.getState().updateConfig(() => ({ phrases: undefined }));
    expect("phrases" in editorStore.getState().config).toBe(false);
  });
});

describe("removing a background and undoing it", () => {
  it("re-inserting after a save leaves the saved video dirty", async () => {
    const { editorStore, isDirty } = await openApp();
    const first = { type: "color" as const, fromAyah: 1, toAyah: 3, color: "#000" };
    const second = { ...first, color: "#fff" };
    const now = new Date().toISOString();
    const project: Project = {
      id: "p2",
      name: "Two",
      title: "Two",
      createdAt: now,
      updatedAt: now,
      config: config({ backgroundChange: { by: "seconds", seconds: 8 }, backgrounds: [first, second] }),
    };
    editorStore.getState().openProject(project);
    editorStore.getState().updateConfig((c) => removeBackground(c, 0));
    editorStore.getState().setProject({ ...editorStore.getState().project!, saved: editorStore.getState().config });
    expect(isDirty(editorStore.getState())).toBe(false);
    editorStore.getState().updateConfig((c) => insertBackground(c, 0, first));
    expect(editorStore.getState().config.backgrounds[0]).toEqual(first);
    expect(isDirty(editorStore.getState())).toBe(true);
  });

  it("raises the video key when another video replaces the open one", async () => {
    const { editorStore } = await openApp();
    const start = editorStore.getState().videoKey;
    editorStore.getState().newVideo();
    expect(editorStore.getState().videoKey).toBe(start + 1);
    editorStore.getState().setConfig({ surah: 3 });
    expect(editorStore.getState().videoKey).toBe(start + 1);
  });
});
