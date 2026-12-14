import { randomUUID } from "node:crypto";
import { PresetSettingsSchema, projectName, type Preset, type PresetSettings, type Project, type VideoConfig } from "@autoayah/core";
import { decrypt, encrypt } from "./crypto.js";
import type { Db, ProjectRow, PresetRow } from "./db/index.js";

export type ApiKeys = {
  pexels?: string;
  unsplash?: string;
  pixabay?: string;
  freesound?: string;
  qfClientId?: string;
  qfClientSecret?: string;
  googleClientId?: string;
  googleClientSecret?: string;
};

export class DbStore {
  private secrets: string[];
  private writeSecret: string;

  constructor(
    private db: Db,
    private appSecret: string,
    otherSecrets: string[] = [],
  ) {
    this.secrets = [...new Set([appSecret, ...otherSecrets])];
    // Keys stay under the secret they were saved with, so local and Docker runs can both read them.
    const writable = (key: string) => this.secrets.find((s) => this.open(key, [s]) !== null);
    this.writeSecret = writable("api_keys") ?? writable("google_tokens") ?? appSecret;
  }

  /** The value under `key` and the secret that opened it, trying each candidate in order. */
  private open<T>(key: string, candidates = this.secrets): { secret: string; value: T } | null {
    const row = this.db.getSecret(key);
    if (!row) return null;
    for (const secret of candidates) {
      try {
        return { secret, value: JSON.parse(decrypt(secret, row.value_enc)) as T };
      } catch {
        /* not this secret */
      }
    }
    return null;
  }

  /** Call after the legacy migration: saved keys that no known secret opens are reported. */
  warnIfUnreadable() {
    if (this.db.getSecret("api_keys") && !this.open("api_keys")) {
      console.warn("[autoayah] Saved API keys can't be read with the current APP_SECRET. Saving keys in Settings will replace them.");
    }
  }

  private toProject(p: ProjectRow): Project {
    return {
      id: p.id,
      name: p.name,
      title: p.title,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
      config: JSON.parse(p.config_json) as VideoConfig,
    };
  }

  listProjects(): Project[] {
    return this.db.listProjects().map((p) => this.toProject(p));
  }

  getProject(id: string): Project | null {
    const p = this.db.getProject(id);
    return p ? this.toProject(p) : null;
  }

  /** With the id of an existing project, updates it; otherwise creates a new one. An omitted title is left as it was. */
  saveProject(input: { id?: string; title?: string | null; config: VideoConfig }): Project {
    const now = new Date().toISOString();
    const existing = input.id ? this.getProject(input.id) : null;
    return this.putProject({
      id: existing?.id ?? randomUUID(),
      name: projectName(input.config),
      title: input.title === undefined ? (existing?.title ?? null) : input.title,
      config: input.config,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
  }

  /** Stores the project exactly as given; used by save and by Undo. */
  putProject(project: Project): Project {
    this.db.upsertProject({
      id: project.id,
      name: project.name,
      title: project.title ?? null,
      config_json: JSON.stringify(project.config),
      created_at: project.createdAt,
      updated_at: project.updatedAt,
    });
    return project;
  }

  /** Keeps updatedAt so renaming does not reorder the list. */
  renameProject(id: string, title: string | null): Project | null {
    const existing = this.getProject(id);
    return existing ? this.putProject({ ...existing, title }) : null;
  }

  deleteProject(id: string) {
    this.db.deleteProject(id);
  }

  listPresets(): Preset[] {
    const presets: Preset[] = [];
    for (const row of this.db.listPresets()) {
      let raw: unknown;
      try {
        raw = JSON.parse(row.settings_json);
      } catch {
        console.warn(`[presets] skipped unreadable preset ${row.id}`);
        continue;
      }
      const settings = PresetSettingsSchema.safeParse(raw);
      if (!settings.success) {
        console.warn(`[presets] skipped unreadable preset ${row.id}`);
        continue;
      }
      presets.push(this.toPreset(row, settings.data));
    }
    return presets;
  }

  createPreset(input: { name: string; settings: PresetSettings; isDefault?: boolean }): Preset {
    const now = new Date().toISOString();
    return this.putPreset({
      id: randomUUID(),
      name: input.name,
      isDefault: input.isDefault ?? false,
      createdAt: now,
      updatedAt: now,
      settings: input.settings,
    });
  }

  putPreset(preset: Preset): Preset {
    this.db.upsertPreset({
      id: preset.id,
      name: preset.name,
      settings_json: JSON.stringify(preset.settings),
      is_default: preset.isDefault ? 1 : 0,
      created_at: preset.createdAt,
      updated_at: preset.updatedAt,
    });
    return preset;
  }

  deletePreset(id: string) {
    this.db.deletePreset(id);
  }

  /** Every preset, readable or not. Returns how many rows were removed. */
  clearPresets(): number {
    return this.db.clearPresets();
  }

  countPresets(): number {
    return this.db.countPresets();
  }

  private toPreset(row: PresetRow, settings: PresetSettings): Preset {
    return {
      id: row.id,
      name: row.name,
      isDefault: row.is_default === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      settings,
    };
  }

  getKeys(): ApiKeys {
    return this.open<ApiKeys>("api_keys")?.value ?? {};
  }

  /** Re-encrypt keys saved under a previous secret (e.g. the old built-in default). */
  migrateSecret(previousSecret: string) {
    if (previousSecret === this.appSecret) return;
    const row = this.db.getSecret("api_keys");
    if (!row || this.open("api_keys")) return;
    try {
      this.setKeys(JSON.parse(decrypt(previousSecret, row.value_enc)) as ApiKeys);
    } catch {
      /* unknown secret — leave as is */
    }
  }

  setKeys(keys: ApiKeys) {
    this.setJson("api_keys", keys);
  }

  getJson<T>(key: string): T | null {
    return this.open<T>(key)?.value ?? null;
  }

  setJson(key: string, value: unknown) {
    this.db.upsertSecret({
      key,
      value_enc: encrypt(this.writeSecret, JSON.stringify(value)),
      updated_at: new Date().toISOString(),
    });
  }

  deleteJson(key: string) {
    this.db.deleteSecret(key);
  }
}
