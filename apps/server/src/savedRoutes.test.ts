import { afterAll, describe, expect, it } from "vitest";
import express from "express";
import { rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { presetSettings, VideoConfigSchema } from "@autoayah/core";
import { Db } from "./db/index.js";
import { savedRoutes } from "./savedRoutes.js";
import { DbStore } from "./stores.js";

const servers: Server[] = [];
const databases: Array<{ db: Db; path: string }> = [];

afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const { db, path: dbPath } of databases) {
    try {
      db.raw.close();
    } catch {
      /* ignore */
    }
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        rmSync(`${dbPath}${suffix}`, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
});

async function setup(requireDbStorage: (res: express.Response) => boolean = () => true) {
  const dbPath = path.join(tmpdir(), `aa-saved-routes-test-${randomUUID()}.db`);
  const db = new Db(dbPath);
  databases.push({ db, path: dbPath });
  const store = new DbStore(db, "test-secret");
  const app = express();
  app.use(express.json());
  app.use(savedRoutes(store, requireDbStorage));
  const server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, () => resolve(started));
  });
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, url: string, body?: unknown) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { store, call };
}

const config = (surah: number, from = 1, to = 3) => VideoConfigSchema.parse({ surah, from, to, reciter: "Alafasy_128kbps" });
const settings = presetSettings(config(1));

describe("saved project routes", () => {
  it("POST without an id twice creates two projects", async () => {
    const { store, call } = await setup();
    const a = await call("POST", "/api/projects", { config: config(1) });
    const b = await call("POST", "/api/projects", { config: config(1) });
    expect(a.json.id).not.toBe(b.json.id);
    expect(store.listProjects()).toHaveLength(2);
  });

  it("POST with a known id updates only that project and keeps its title", async () => {
    const { store, call } = await setup();
    const a = await call("POST", "/api/projects", { title: "Morning", config: config(1) });
    const b = await call("POST", "/api/projects", { title: "Other", config: config(1, 2, 4) });
    const updated = await call("POST", "/api/projects", { id: a.json.id, config: config(1, 1, 9) });
    expect(updated.json.id).toBe(a.json.id);
    expect(updated.json.title).toBe("Morning");
    expect(store.listProjects()).toHaveLength(2);
    expect(store.getProject(a.json.id)?.config.to).toBe(9);
    expect(store.getProject(b.json.id)?.config.to).toBe(4);
  });

  it("POST with an unknown id answers 404 and stores nothing", async () => {
    const { store, call } = await setup();
    const res = await call("POST", "/api/projects", { id: "missing", config: config(1) });
    expect(res.status).toBe(404);
    expect(store.listProjects()).toHaveLength(0);
  });

  it("PATCH renames, null clears the title, and an unknown id is 404", async () => {
    const { call } = await setup();
    const a = await call("POST", "/api/projects", { title: "Old", config: config(1) });
    const renamed = await call("PATCH", `/api/projects/${a.json.id}`, { title: "New" });
    expect(renamed.json.title).toBe("New");
    const cleared = await call("PATCH", `/api/projects/${a.json.id}`, { title: null });
    expect(cleared.json.title).toBeNull();
    expect((await call("PATCH", "/api/projects/missing", { title: "X" })).status).toBe(404);
  });

  it("PUT stores an old-format config as given and rejects a mismatched id", async () => {
    const { call } = await setup();
    const a = await call("POST", "/api/projects", { config: config(1) });
    const legacy = {
      id: "legacy-1",
      name: "Legacy",
      title: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      config: { surah: 1, from: 1, to: 7, reciter: "not-a-reciter", legacyKey: "kept" },
    };
    expect((await call("PUT", "/api/projects/legacy-1", legacy)).status).toBe(200);
    const list = await call("GET", "/api/projects");
    expect(list.json.find((p: { id: string }) => p.id === "legacy-1").config).toEqual(legacy.config);
    expect((await call("PUT", `/api/projects/${a.json.id}`, legacy)).status).toBe(400);
  });

  it("DELETE then PUT of the same project restores it", async () => {
    const { store, call } = await setup();
    const a = await call("POST", "/api/projects", { title: "Keep", config: config(1) });
    const snapshot = (await call("GET", "/api/projects")).json[0];
    expect((await call("DELETE", `/api/projects/${a.json.id}`)).json).toEqual({ ok: true });
    expect(store.getProject(a.json.id)).toBeNull();
    expect((await call("PUT", `/api/projects/${snapshot.id}`, snapshot)).status).toBe(200);
    expect(store.getProject(a.json.id)).toEqual(snapshot);
  });

  it("stores nothing when requireDbStorage refuses the request", async () => {
    const { store, call } = await setup((res) => {
      res.status(400).json({ error: "hosted" });
      return false;
    });
    expect((await call("POST", "/api/projects", { config: config(1) })).status).toBe(400);
    expect((await call("POST", "/api/presets", { name: "A", settings })).status).toBe(400);
    expect(store.listProjects()).toHaveLength(0);
    expect(store.listPresets()).toHaveLength(0);
  });
});

describe("preset routes", () => {
  it("a second default clears the first", async () => {
    const { call } = await setup();
    const a = await call("POST", "/api/presets", { name: "A", settings, isDefault: true });
    const b = await call("POST", "/api/presets", { name: "B", settings, isDefault: true });
    const defaults = (await call("GET", "/api/presets")).json.filter((p: { isDefault: boolean }) => p.isDefault);
    expect(defaults.map((p: { id: string }) => p.id)).toEqual([b.json.id]);
    expect(a.json.id).not.toBe(b.json.id);
  });

  it("PUT stores the preset and rejects a mismatched id", async () => {
    const { store, call } = await setup();
    const a = await call("POST", "/api/presets", { name: "A", settings });
    expect((await call("PUT", `/api/presets/${a.json.id}`, { ...a.json, name: "Renamed" })).status).toBe(200);
    expect(store.listPresets().find((p) => p.id === a.json.id)?.name).toBe("Renamed");
    expect((await call("PUT", "/api/presets/other", { ...a.json, name: "X" })).status).toBe(400);
  });

  it("DELETE removes one preset", async () => {
    const { store, call } = await setup();
    const a = await call("POST", "/api/presets", { name: "A", settings });
    const b = await call("POST", "/api/presets", { name: "B", settings });
    expect((await call("DELETE", `/api/presets/${b.json.id}`)).json).toEqual({ ok: true });
    expect(store.listPresets().map((p) => p.id)).toEqual([a.json.id]);
  });

  it("clear removes every preset and answers how many", async () => {
    const { store, call } = await setup();
    await call("POST", "/api/presets", { name: "A", settings });
    await call("POST", "/api/presets", { name: "B", settings });
    expect((await call("POST", "/api/presets/clear")).json).toEqual({ removed: 2 });
    expect(store.listPresets()).toHaveLength(0);
  });
});
