import type { AppConfig, Preset, PresetSettings, Project, VideoConfig } from "@autoayah/core";
import { api } from "./api";
import { browserStore } from "./browserStore";

/** Projects and presets, stored on the server or in the browser depending on the mode. */
export type SavedItems = {
  listProjects(): Promise<Project[]>;
  saveProject(input: { id?: string; title?: string | null; config: VideoConfig }): Promise<Project>;
  putProject(project: Project): Promise<Project>;
  renameProject(id: string, title: string | null): Promise<Project>;
  deleteProject(id: string): Promise<unknown>;
  listPresets(): Promise<Preset[]>;
  createPreset(input: { name: string; settings: PresetSettings; isDefault?: boolean }): Promise<Preset>;
  putPreset(preset: Preset): Promise<Preset>;
  deletePreset(id: string): Promise<unknown>;
};

export const savedItems = (mode: AppConfig["storageMode"] | undefined): SavedItems => (mode === "browser" ? browserStore : api);

/** The preset new videos start from, if the user chose one. */
export const defaultPreset = async (mode: AppConfig["storageMode"] | undefined) =>
  (await savedItems(mode).listPresets()).find((p) => p.isDefault);
