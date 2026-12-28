import Dexie, { type Table } from "dexie";
import { PresetSchema, ProjectSchema, TitleSchema, projectName, type Preset, type PresetSettings, type Project, type VideoConfig } from "@autoayah/core";
import type { MediaResult } from "./api";
import { favouriteRow, overflowIds, savedId, savedView, usedRow, type SavedRow, type SavedView } from "./savedMedia";

export type BrowserKeys = {
  pexels?: string;
  unsplash?: string;
  pixabay?: string;
  freesound?: string;
  qfClientId?: string;
  qfClientSecret?: string;
};

class AutoAyahDB extends Dexie {
  projects!: Table<Project, string>;
  presets!: Table<Preset, string>;
  keys!: Table<{ id: string } & BrowserKeys, string>;
  savedMedia!: Table<SavedRow, string>;

  constructor() {
    super("autoayah");
    this.version(1).stores({
      projects: "id, updatedAt",
      keys: "id",
    });
    this.version(2).stores({
      presets: "id, createdAt",
    });
    this.version(3).stores({
      savedMedia: "id, kind",
    });
  }
}

const db = new AutoAyahDB();

export const browserStore = {
  async listProjects(): Promise<Project[]> {
    return db.projects.orderBy("updatedAt").reverse().toArray();
  },
  /** Without an id, creates a project; with the id of an existing one, updates it. An unknown id throws, like the server's 404. An omitted title is left as it was. */
  async saveProject(input: { id?: string; title?: string | null; config: VideoConfig }): Promise<Project> {
    const now = new Date().toISOString();
    const existing = input.id ? await db.projects.get(input.id) : undefined;
    if (input.id && !existing) throw new Error("Project not found");
    return this.putProject({
      id: existing?.id ?? crypto.randomUUID(),
      name: projectName(input.config),
      title: input.title === undefined ? (existing?.title ?? null) : input.title,
      config: input.config,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
  },
  /** Stores the project exactly as given; used by save and by Undo. */
  async putProject(project: Project): Promise<Project> {
    await db.projects.put(project);
    return project;
  },
  /** Keeps updatedAt so renaming does not reorder the list. */
  async renameProject(id: string, title: string | null): Promise<Project> {
    const existing = await db.projects.get(id);
    if (!existing) throw new Error("Project not found");
    return this.putProject({ ...existing, title });
  },
  async deleteProject(id: string) {
    await db.projects.delete(id);
  },
  async listPresets(): Promise<Preset[]> {
    const rows = await db.presets.orderBy("createdAt").toArray();
    return rows.filter((p) => {
      const ok = PresetSchema.safeParse(p).success;
      if (!ok) console.warn("[presets] skipped unreadable preset", p.id);
      return ok;
    });
  },
  async createPreset(input: { name: string; settings: PresetSettings; isDefault?: boolean }): Promise<Preset> {
    const now = new Date().toISOString();
    return this.putPreset({
      id: crypto.randomUUID(),
      name: input.name,
      isDefault: input.isDefault ?? false,
      createdAt: now,
      updatedAt: now,
      settings: input.settings,
    });
  },
  /** Making a preset the default clears the default on the others. */
  async putPreset(preset: Preset): Promise<Preset> {
    await db.transaction("rw", db.presets, async () => {
      if (preset.isDefault) await db.presets.filter((p) => p.id !== preset.id && p.isDefault).modify({ isDefault: false });
      await db.presets.put(preset);
    });
    return preset;
  },
  async deletePreset(id: string) {
    await db.presets.delete(id);
  },
  async getKeys(): Promise<BrowserKeys> {
    const { id: _id, ...keys } = (await db.keys.get("default")) ?? { id: "default" };
    return keys;
  },
  async setKeys(keys: BrowserKeys) {
    await db.keys.put({ id: "default", ...keys });
  },
  async listSavedMedia(kind: "image" | "video"): Promise<SavedView> {
    return savedView(await db.savedMedia.where("kind").equals(kind).toArray(), kind);
  },
  async markMediaUsed(m: MediaResult) {
    await db.transaction("rw", db.savedMedia, async () => {
      const existing = await db.savedMedia.get(savedId(m));
      await db.savedMedia.put(usedRow(existing, m, Date.now()));
      await db.savedMedia.bulkDelete(overflowIds(await db.savedMedia.where("kind").equals(m.type).toArray()));
    });
  },
  async favouriteMedia(m: MediaResult, on: boolean) {
    await db.transaction("rw", db.savedMedia, async () => {
      const row = favouriteRow(await db.savedMedia.get(savedId(m)), m, on, Date.now());
      if (row) await db.savedMedia.put(row);
      else await db.savedMedia.delete(savedId(m));
    });
  },
  exportProject(project: Project) {
    return JSON.stringify(project, null, 2);
  },
  /** Validates an exported project; the import gets a fresh id so it never overwrites an existing one. The title is kept only when valid. */
  importProject(json: string): { config: VideoConfig; title?: string } {
    const raw: unknown = JSON.parse(json);
    const parsed = ProjectSchema.pick({ config: true }).safeParse(raw);
    if (!parsed.success) throw new Error(`Invalid project file: ${parsed.error.issues[0]?.message ?? "unknown error"}`);
    const title = TitleSchema.safeParse((raw as { title?: unknown }).title);
    return { config: parsed.data.config, title: title.success ? title.data : undefined };
  },
};
