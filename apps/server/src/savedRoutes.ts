import express from "express";
import { z } from "zod";
import { PresetSchema, PresetSettingsSchema, ProjectSchema, TitleSchema, VideoConfigSchema, type Project } from "@autoayah/core";
import { handle, notFound } from "./http.js";
import type { DbStore } from "./stores.js";

/** Saved projects and presets (self-hosted DB). `requireDbStorage` answers 400 and returns false in hosted mode. */
export function savedRoutes(store: DbStore, requireDbStorage: (res: express.Response) => boolean): express.Router {
  const router = express.Router();

  router.get("/api/projects", (_req, res) => {
    if (requireDbStorage(res)) res.json(store.listProjects());
  });
  router.post(
    "/api/projects",
    handle(async (req, res) => {
      if (!requireDbStorage(res)) return;
      const config = VideoConfigSchema.parse(req.body?.config ?? {});
      const id = typeof req.body?.id === "string" && req.body.id ? req.body.id : undefined;
      const title = TitleSchema.nullable().optional().parse(req.body?.title);
      if (id && !store.getProject(id)) return notFound(res);
      res.json(store.saveProject({ id, title, config }));
    }),
  );
  router.put(
    "/api/projects/:id",
    handle(async (req, res) => {
      if (!requireDbStorage(res)) return;
      // Stored configs may predate today's schema; the editor validates on open.
      const project = ProjectSchema.extend({ config: z.record(z.string(), z.unknown()) }).parse(req.body) as Project;
      if (project.id !== req.params.id) throw new Error("project id does not match the URL");
      res.json(store.putProject(project));
    }),
  );
  router.patch(
    "/api/projects/:id",
    handle(async (req, res) => {
      if (!requireDbStorage(res)) return;
      const { title } = z.object({ title: TitleSchema.nullable() }).parse(req.body ?? {});
      const project = store.renameProject(req.params.id as string, title);
      if (!project) return notFound(res);
      res.json(project);
    }),
  );
  router.delete("/api/projects/:id", (req, res) => {
    if (!requireDbStorage(res)) return;
    store.deleteProject(req.params.id);
    res.json({ ok: true });
  });
  router.get(
    "/api/presets",
    handle(async (_req, res) => {
      if (!requireDbStorage(res)) return;
      res.json(store.listPresets());
    }),
  );
  router.post(
    "/api/presets",
    handle(async (req, res) => {
      if (!requireDbStorage(res)) return;
      const body = z
        .object({ name: TitleSchema, settings: PresetSettingsSchema, isDefault: z.boolean().optional() })
        .parse(req.body ?? {});
      res.json(store.createPreset(body));
    }),
  );
  router.put(
    "/api/presets/:id",
    handle(async (req, res) => {
      if (!requireDbStorage(res)) return;
      const preset = PresetSchema.parse(req.body);
      if (preset.id !== req.params.id) throw new Error("preset id does not match the URL");
      res.json(store.putPreset(preset));
    }),
  );
  router.delete(
    "/api/presets/:id",
    handle(async (req, res) => {
      if (!requireDbStorage(res)) return;
      store.deletePreset(req.params.id as string);
      res.json({ ok: true });
    }),
  );
  router.post(
    "/api/presets/clear",
    handle(async (_req, res) => {
      if (!requireDbStorage(res)) return;
      res.json({ removed: store.clearPresets() });
    }),
  );
  router.post(
    "/api/projects/clear",
    handle(async (_req, res) => {
      if (!requireDbStorage(res)) return;
      const projects = store.listProjects();
      for (const p of projects) store.deleteProject(p.id);
      res.json({ removed: projects.length });
    }),
  );

  return router;
}
