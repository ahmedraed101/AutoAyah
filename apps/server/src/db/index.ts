import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

export type JobRow = {
  id: string;
  parent_id: string | null;
  config_hash: string;
  config_json: string;
  status: string;
  progress: number;
  output_url: string | null;
  output_paths_json: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
};

export type ProjectRow = {
  id: string;
  name: string;
  title: string | null;
  config_json: string;
  created_at: string;
  updated_at: string;
};

export type PresetRow = {
  id: string;
  name: string;
  settings_json: string;
  is_default: number;
  created_at: string;
  updated_at: string;
};

export type SecretRow = { key: string; value_enc: string; updated_at: string };
export type VerdictRow = {
  id: string;
  provider: string;
  media_id: string;
  has_person: number;
  confidence: number;
  method: string;
  created_at: string;
};

export class Db {
  readonly raw: DatabaseSync;

  constructor(dbPath: string) {
    mkdirSync(path.dirname(dbPath), { recursive: true });
    this.raw = new DatabaseSync(dbPath);
    this.raw.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    this.raw.exec(`
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        parent_id TEXT,
        config_hash TEXT NOT NULL,
        config_json TEXT NOT NULL,
        status TEXT NOT NULL,
        progress REAL NOT NULL DEFAULT 0,
        output_url TEXT,
        output_paths_json TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT
      );
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        config_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS presets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        settings_json TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS secrets (
        key TEXT PRIMARY KEY,
        value_enc TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS media_verdicts (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        media_id TEXT NOT NULL,
        has_person INTEGER NOT NULL,
        confidence REAL NOT NULL,
        method TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS media_library (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        item_json TEXT NOT NULL,
        preview_file TEXT,
        checked INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS media_cursors (
        key TEXT PRIMARY KEY,
        next_page INTEGER NOT NULL,
        done INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS saved_media (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        item_json TEXT NOT NULL,
        favourite_at TEXT,
        used_at TEXT
      );
      CREATE INDEX IF NOT EXISTS jobs_status_idx ON jobs(status);
      CREATE INDEX IF NOT EXISTS jobs_hash_idx ON jobs(config_hash);
      CREATE INDEX IF NOT EXISTS jobs_created_idx ON jobs(created_at);
      CREATE TABLE IF NOT EXISTS series (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        config_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS series_items (
        series_id TEXT NOT NULL,
        unit_key TEXT NOT NULL,
        job_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (series_id, unit_key)
      );
      CREATE TABLE IF NOT EXISTS uploads (
        job_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        url TEXT,
        uploaded_at TEXT NOT NULL,
        PRIMARY KEY (job_id, platform)
      );
      CREATE TABLE IF NOT EXISTS series_jobs (
        series_id TEXT NOT NULL,
        unit_key TEXT NOT NULL,
        job_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (series_id, job_id)
      );
      CREATE INDEX IF NOT EXISTS series_items_job_idx ON series_items(job_id);
      CREATE INDEX IF NOT EXISTS series_jobs_job_idx ON series_jobs(job_id);
      CREATE INDEX IF NOT EXISTS uploads_job_idx ON uploads(job_id);
      INSERT OR IGNORE INTO series_jobs (series_id, unit_key, job_id, created_at)
        SELECT series_id, unit_key, job_id, created_at FROM series_items;
    `);
    const columns = this.raw.prepare("PRAGMA table_info(projects)").all() as { name: string }[];
    if (!columns.some((c) => c.name === "title")) this.raw.exec("ALTER TABLE projects ADD COLUMN title TEXT");
  }

  // Jobs
  insertJob(row: JobRow) {
    this.raw
      .prepare(
        `INSERT INTO jobs (id,parent_id,config_hash,config_json,status,progress,output_url,output_paths_json,error,created_at,updated_at,started_at,finished_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        row.id,
        row.parent_id,
        row.config_hash,
        row.config_json,
        row.status,
        row.progress,
        row.output_url,
        row.output_paths_json,
        row.error,
        row.created_at,
        row.updated_at,
        row.started_at,
        row.finished_at,
      );
  }

  getJob(id: string): JobRow | undefined {
    return this.raw.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
  }

  listJobs(limit = 1000): JobRow[] {
    return this.raw.prepare("SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?").all(limit) as JobRow[];
  }

  countJobsSince(isoTime: string): number {
    const row = this.raw.prepare("SELECT COUNT(*) AS n FROM jobs WHERE created_at >= ? AND parent_id IS NULL").get(isoTime) as { n: number };
    return row.n;
  }

  finishedBefore(isoTime: string): JobRow[] {
    return this.raw
      .prepare("SELECT * FROM jobs WHERE finished_at IS NOT NULL AND finished_at < ? AND status IN ('done','failed','cancelled')")
      .all(isoTime) as JobRow[];
  }

  jobsByStatus(status: string): JobRow[] {
    return this.raw.prepare("SELECT * FROM jobs WHERE status = ? ORDER BY created_at").all(status) as JobRow[];
  }

  jobsByHash(hash: string): JobRow[] {
    return this.raw.prepare("SELECT * FROM jobs WHERE config_hash = ?").all(hash) as JobRow[];
  }

  /** Other jobs that list this output file. */
  jobsOutputtingPath(filePath: string, exceptId: string): JobRow[] {
    const needle = JSON.stringify(filePath).slice(1, -1);
    const rows = this.raw
      .prepare("SELECT * FROM jobs WHERE id <> ? AND output_paths_json IS NOT NULL AND instr(output_paths_json, ?) > 0")
      .all(exceptId, needle) as JobRow[];
    return rows.filter((row) => {
      try {
        return (JSON.parse(row.output_paths_json!) as unknown[]).includes(filePath);
      } catch {
        return false;
      }
    });
  }

  updateJob(id: string, patch: Partial<JobRow>) {
    const keys = Object.keys(patch) as (keyof JobRow)[];
    if (!keys.length) return;
    const sets = keys.map((k) => `${k} = ?`).join(", ");
    this.raw
      .prepare(`UPDATE jobs SET ${sets} WHERE id = ?`)
      .run(...keys.map((k) => patch[k] as string | number | null), id);
  }

  deleteJobs(ids: string[]) {
    const stmt = this.raw.prepare("DELETE FROM jobs WHERE id = ?");
    for (const id of ids) stmt.run(id);
  }

  /** Finished files always sit directly in the output folder, so their stored absolute paths follow it when the data folder moves. */
  rebaseOutputPaths(outDir: string): number {
    const rows = this.raw
      .prepare("SELECT id, output_paths_json FROM jobs WHERE output_paths_json IS NOT NULL")
      .all() as { id: string; output_paths_json: string }[];
    const update = this.raw.prepare("UPDATE jobs SET output_paths_json = ? WHERE id = ?");
    let changed = 0;
    this.raw.exec("BEGIN");
    try {
      for (const row of rows) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(row.output_paths_json);
        } catch {
          continue;
        }
        if (!Array.isArray(parsed) || !parsed.every((p) => typeof p === "string")) continue;
        const paths = parsed as string[];
        const rebased = paths.map((p) => path.join(outDir, path.basename(p)));
        if (rebased.every((p, i) => p === paths[i])) continue;
        update.run(JSON.stringify(rebased), row.id);
        changed++;
      }
      this.raw.exec("COMMIT");
    } catch (e) {
      this.raw.exec("ROLLBACK");
      throw e;
    }
    return changed;
  }

  deleteVerdictsByMethod(method: string) {
    this.raw.prepare("DELETE FROM media_verdicts WHERE method = ?").run(method);
  }

  // Projects
  listProjects(): ProjectRow[] {
    return this.raw.prepare("SELECT * FROM projects ORDER BY updated_at DESC").all() as ProjectRow[];
  }

  getProject(id: string): ProjectRow | undefined {
    return this.raw.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;
  }

  upsertProject(row: ProjectRow) {
    this.raw
      .prepare(
        `INSERT INTO projects (id,name,title,config_json,created_at,updated_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, title=excluded.title, config_json=excluded.config_json, updated_at=excluded.updated_at`,
      )
      .run(row.id, row.name, row.title, row.config_json, row.created_at, row.updated_at);
  }

  deleteProject(id: string) {
    this.raw.prepare("DELETE FROM projects WHERE id = ?").run(id);
  }

  // Presets
  listPresets(): PresetRow[] {
    return this.raw.prepare("SELECT * FROM presets ORDER BY created_at").all() as PresetRow[];
  }

  getPreset(id: string): PresetRow | undefined {
    return this.raw.prepare("SELECT * FROM presets WHERE id = ?").get(id) as PresetRow | undefined;
  }

  /** Runs `fn` in one transaction: nothing it writes is kept if it throws. Calls inside must not open their own. */
  transaction<T>(fn: () => T): T {
    this.raw.exec("BEGIN");
    try {
      const result = fn();
      this.raw.exec("COMMIT");
      return result;
    } catch (e) {
      this.raw.exec("ROLLBACK");
      throw e;
    }
  }

  /** A default is unique: saving one clears the others in the same transaction. */
  upsertPreset(row: PresetRow) {
    this.raw.exec("BEGIN");
    try {
      if (row.is_default === 1) this.raw.prepare("UPDATE presets SET is_default = 0 WHERE id <> ?").run(row.id);
      this.raw
        .prepare(
          `INSERT INTO presets (id,name,settings_json,is_default,created_at,updated_at) VALUES (?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET name=excluded.name, settings_json=excluded.settings_json,
             is_default=excluded.is_default, updated_at=excluded.updated_at`,
        )
        .run(row.id, row.name, row.settings_json, row.is_default, row.created_at, row.updated_at);
      this.raw.exec("COMMIT");
    } catch (e) {
      this.raw.exec("ROLLBACK");
      throw e;
    }
  }

  deletePreset(id: string) {
    this.raw.prepare("DELETE FROM presets WHERE id = ?").run(id);
  }

  clearPresets(): number {
    return Number(this.raw.prepare("DELETE FROM presets").run().changes);
  }

  countPresets(): number {
    const row = this.raw.prepare("SELECT COUNT(*) AS n FROM presets").get() as { n: number };
    return row.n;
  }

  // Secrets
  getSecret(key: string): SecretRow | undefined {
    return this.raw.prepare("SELECT * FROM secrets WHERE key = ?").get(key) as SecretRow | undefined;
  }

  upsertSecret(row: SecretRow) {
    this.raw
      .prepare(
        `INSERT INTO secrets (key,value_enc,updated_at) VALUES (?,?,?)
         ON CONFLICT(key) DO UPDATE SET value_enc=excluded.value_enc, updated_at=excluded.updated_at`,
      )
      .run(row.key, row.value_enc, row.updated_at);
  }

  deleteSecret(key: string) {
    this.raw.prepare("DELETE FROM secrets WHERE key = ?").run(key);
  }

  // Verdicts
  getVerdict(id: string): VerdictRow | undefined {
    return this.raw.prepare("SELECT * FROM media_verdicts WHERE id = ?").get(id) as VerdictRow | undefined;
  }

  insertVerdict(row: VerdictRow) {
    this.raw
      .prepare(
        `INSERT OR IGNORE INTO media_verdicts (id,provider,media_id,has_person,confidence,method,created_at) VALUES (?,?,?,?,?,?,?)`,
      )
      .run(row.id, row.provider, row.media_id, row.has_person, row.confidence, row.method, row.created_at);
  }

  // Background media library
  listLibraryMedia(kind: string): LibraryMediaRow[] {
    return this.raw.prepare("SELECT * FROM media_library WHERE kind = ? ORDER BY rowid").all(kind) as LibraryMediaRow[];
  }

  getLibraryMedia(id: string): LibraryMediaRow | undefined {
    return this.raw.prepare("SELECT * FROM media_library WHERE id = ?").get(id) as LibraryMediaRow | undefined;
  }

  hasLibraryMedia(id: string): boolean {
    return Boolean(this.raw.prepare("SELECT 1 FROM media_library WHERE id = ?").get(id));
  }

  insertLibraryMedia(row: LibraryMediaRow) {
    this.raw
      .prepare(`INSERT OR IGNORE INTO media_library (id,kind,item_json,preview_file,checked,created_at) VALUES (?,?,?,?,?,?)`)
      .run(row.id, row.kind, row.item_json, row.preview_file, row.checked, row.created_at);
  }

  markLibraryMediaChecked(id: string) {
    this.raw.prepare("UPDATE media_library SET checked = 1 WHERE id = ?").run(id);
  }

  deleteLibraryMedia(id: string) {
    this.raw.prepare("DELETE FROM media_library WHERE id = ?").run(id);
  }

  clearLibraryMedia() {
    this.raw.prepare("DELETE FROM media_library").run();
  }

  /** Newest insert first, so callers can sort by their timestamps and keep ties in call order. */
  listSavedMedia(kind: string): SavedMediaRow[] {
    return this.raw.prepare("SELECT * FROM saved_media WHERE kind = ? ORDER BY rowid DESC").all(kind) as SavedMediaRow[];
  }

  getSavedMedia(id: string): SavedMediaRow | undefined {
    return this.raw.prepare("SELECT * FROM saved_media WHERE id = ?").get(id) as SavedMediaRow | undefined;
  }

  putSavedMedia(row: SavedMediaRow) {
    this.raw
      .prepare(
        `INSERT INTO saved_media (id,kind,item_json,favourite_at,used_at) VALUES (?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, item_json=excluded.item_json,
           favourite_at=excluded.favourite_at, used_at=excluded.used_at`,
      )
      .run(row.id, row.kind, row.item_json, row.favourite_at, row.used_at);
  }

  deleteSavedMedia(id: string) {
    this.raw.prepare("DELETE FROM saved_media WHERE id = ?").run(id);
  }

  getCursor(key: string): CursorRow | undefined {
    return this.raw.prepare("SELECT * FROM media_cursors WHERE key = ?").get(key) as CursorRow | undefined;
  }

  setCursor(row: CursorRow) {
    this.raw
      .prepare(`INSERT INTO media_cursors (key,next_page,done) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET next_page=excluded.next_page, done=excluded.done`)
      .run(row.key, row.next_page, row.done);
  }

  // Automation series
  listSeries(): SeriesRow[] {
    return this.raw.prepare("SELECT * FROM series ORDER BY updated_at DESC").all() as SeriesRow[];
  }

  getSeries(id: string): SeriesRow | undefined {
    return this.raw.prepare("SELECT * FROM series WHERE id = ?").get(id) as SeriesRow | undefined;
  }

  insertSeries(row: SeriesRow) {
    this.raw
      .prepare(`INSERT INTO series (id,name,config_json,created_at,updated_at) VALUES (?,?,?,?,?)`)
      .run(row.id, row.name, row.config_json, row.created_at, row.updated_at);
  }

  updateSeries(row: SeriesRow) {
    this.raw
      .prepare(`UPDATE series SET name = ?, config_json = ?, updated_at = ? WHERE id = ?`)
      .run(row.name, row.config_json, row.updated_at, row.id);
  }

  deleteSeries(id: string) {
    this.raw.prepare("DELETE FROM series_jobs WHERE series_id = ?").run(id);
    this.raw.prepare("DELETE FROM series_items WHERE series_id = ?").run(id);
    this.raw.prepare("DELETE FROM series WHERE id = ?").run(id);
  }

  listSeriesItems(seriesId: string): SeriesItemRow[] {
    return this.raw.prepare("SELECT * FROM series_items WHERE series_id = ?").all(seriesId) as SeriesItemRow[];
  }

  upsertSeriesItem(row: SeriesItemRow) {
    this.raw
      .prepare(
        `INSERT INTO series_items (series_id,unit_key,job_id,created_at) VALUES (?,?,?,?)
         ON CONFLICT(series_id, unit_key) DO UPDATE SET job_id = excluded.job_id, created_at = excluded.created_at`,
      )
      .run(row.series_id, row.unit_key, row.job_id, row.created_at);
    this.raw
      .prepare(`INSERT OR IGNORE INTO series_jobs (series_id,unit_key,job_id,created_at) VALUES (?,?,?,?)`)
      .run(row.series_id, row.unit_key, row.job_id, row.created_at);
  }

  hasSeriesJob(jobId: string): boolean {
    return Boolean(this.raw.prepare("SELECT 1 FROM series_jobs WHERE job_id = ?").get(jobId));
  }

  seriesJobIds(): string[] {
    return (this.raw.prepare("SELECT job_id FROM series_items").all() as { job_id: string }[]).map((row) => row.job_id);
  }

  /** Queued manual-lane jobs: never created by a series run. FIFO by created_at. */
  queuedManual(): JobRow[] {
    return this.raw
      .prepare(
        `SELECT * FROM jobs
         WHERE status = 'queued' AND id NOT IN (SELECT job_id FROM series_jobs)
         ORDER BY created_at`,
      )
      .all() as JobRow[];
  }

  /** Queued series-lane jobs grouped by their lowest-series-id lane owner, each group FIFO by created_at. */
  queuedBySeries(): Map<string, JobRow[]> {
    const rows = this.raw
      .prepare(
        `SELECT j.*, MIN(s.series_id) AS series_id
         FROM jobs j JOIN series_jobs s ON s.job_id = j.id
         WHERE j.status = 'queued'
         GROUP BY j.id
         ORDER BY j.created_at`,
      )
      .all() as (JobRow & { series_id: string })[];
    const lanes = new Map<string, JobRow[]>();
    for (const row of rows) {
      const list = lanes.get(row.series_id) ?? [];
      list.push(row);
      lanes.set(row.series_id, list);
    }
    return lanes;
  }

  /** Which series lane owns a job, if any: the lowest linked series id. */
  seriesLaneOf(jobIds: string[]): Map<string, string> {
    const out = new Map<string, string>();
    for (let i = 0; i < jobIds.length; i += 400) {
      const chunk = jobIds.slice(i, i + 400);
      const marks = chunk.map(() => "?").join(",");
      const rows = this.raw
        .prepare(`SELECT job_id, MIN(series_id) AS series_id FROM series_jobs WHERE job_id IN (${marks}) GROUP BY job_id`)
        .all(...chunk) as { job_id: string; series_id: string }[];
      for (const row of rows) out.set(row.job_id, row.series_id);
    }
    return out;
  }

  jobsByIds(ids: string[]): JobRow[] {
    const out: JobRow[] = [];
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      const marks = chunk.map(() => "?").join(",");
      out.push(...(this.raw.prepare(`SELECT * FROM jobs WHERE id IN (${marks})`).all(...chunk) as JobRow[]));
    }
    return out;
  }

  /** Finished videos made by hand: not a batch child, and not created by a series. */
  publishedJobs(): JobRow[] {
    return this.raw
      .prepare(
        `SELECT * FROM jobs
         WHERE status = 'done' AND parent_id IS NULL
           AND id NOT IN (SELECT job_id FROM series_jobs)
         ORDER BY created_at DESC`,
      )
      .all() as JobRow[];
  }

  listUploads(jobIds: string[]): UploadRow[] {
    const out: UploadRow[] = [];
    for (let i = 0; i < jobIds.length; i += 400) {
      const chunk = jobIds.slice(i, i + 400);
      const marks = chunk.map(() => "?").join(",");
      out.push(...(this.raw.prepare(`SELECT * FROM uploads WHERE job_id IN (${marks})`).all(...chunk) as UploadRow[]));
    }
    return out;
  }

  upsertUpload(row: UploadRow) {
    this.raw
      .prepare(
        `INSERT INTO uploads (job_id,platform,url,uploaded_at) VALUES (?,?,?,?)
         ON CONFLICT(job_id, platform) DO UPDATE SET url = excluded.url, uploaded_at = excluded.uploaded_at`,
      )
      .run(row.job_id, row.platform, row.url, row.uploaded_at);
  }

  deleteUpload(jobId: string, platform: string) {
    this.raw.prepare("DELETE FROM uploads WHERE job_id = ? AND platform = ?").run(jobId, platform);
  }
}

export type LibraryMediaRow = {
  id: string;
  kind: string;
  item_json: string;
  preview_file: string | null;
  checked: number;
  created_at: string;
};

export type CursorRow = { key: string; next_page: number; done: number };

export type SavedMediaRow = {
  id: string;
  kind: string;
  item_json: string;
  favourite_at: string | null;
  used_at: string | null;
};

export type SeriesRow = { id: string; name: string; config_json: string; created_at: string; updated_at: string };
export type SeriesItemRow = { series_id: string; unit_key: string; job_id: string; created_at: string };
export type UploadRow = { job_id: string; platform: string; url: string | null; uploaded_at: string };

export function openDb(dbPath: string) {
  return new Db(dbPath);
}
