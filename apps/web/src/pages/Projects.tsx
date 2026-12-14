import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { Project, VideoConfig } from "@autoayah/core";
import { browserStore } from "../browserStore";
import { CaptionCopy } from "../components/Caption";
import { ConfigSummary, useDifferences } from "../components/ConfigSummary";
import { showToast } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { NameDialog } from "../components/NameDialog";
import { Empty, SurahLabel } from "../components/SurahLabel";
import { savedItems } from "../savedItems";
import { undoTo } from "../undo";
import { editorStore, hasUnsavedWork, takeSnapshot, useEditor, type OpenProject } from "../store";
import { projectLabel, useSurahs } from "../surahs";

type Detached = { project: OpenProject; config: VideoConfig };

export function Projects() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const { appConfig, openProject, lang } = useEditor();
  const surahs = useSurahs();
  const store = savedItems(appConfig?.storageMode);
  const [items, setItems] = useState<Project[]>([]);
  const [error, setError] = useState<string>();
  const [renaming, setRenaming] = useState<Project>();

  const load = async () => {
    try {
      setItems(await store.listProjects());
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    if (appConfig) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appConfig?.storageMode]);

  const differences = useDifferences(items.map((p) => p.config));
  const open = (p: Project) => {
    const snapshot = takeSnapshot(editorStore.getState());
    if (!openProject(p)) {
      setError(editorStore.getState().configError);
      return;
    }
    if (hasUnsavedWork(snapshot)) {
      showToast(t("projectOpened", { name: projectLabel(p, surahs, lang) }), { undo: () => undoTo(editorStore, snapshot) });
    }
    nav("/");
  };

  const restoreDeleted = async (p: Project, detached?: Detached) => {
    await store.putProject(p);
    const editor = editorStore.getState();
    if (detached && !editor.project && editor.config === detached.config) editor.setProject(detached.project);
    await load();
  };

  const remove = async (p: Project) => {
    const editor = editorStore.getState();
    const current = editor.project;
    const detached = current?.id === p.id ? { project: current, config: editor.config } : undefined;
    try {
      await store.deleteProject(p.id);
    } catch (e) {
      showToast((e as Error).message, { error: true });
      return;
    }
    if (detached) editorStore.getState().setProject(undefined);
    await load();
    showToast(t("projectDeleted", { name: projectLabel(p, surahs, lang) }), { undo: () => restoreDeleted(p, detached) });
  };

  const rename = async (p: Project, title: string) => {
    const updated = await store.renameProject(p.id, title || null);
    const editor = editorStore.getState();
    const current = editor.project;
    if (current?.id === p.id) editor.setProject({ ...current, title: updated.title ?? null });
    await load();
  };

  const onImport = async (file: File) => {
    try {
      const { config, title } = browserStore.importProject(await file.text());
      await store.saveProject({ title, config });
      await load();
    } catch (e) {
      showToast((e as Error).message, { error: true });
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1>{t("projects")}</h1>
        <label className="btn btn-quiet">
          <Icon name="upload" size={18} />
          {t("importJson")}
          <input
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void onImport(f);
            }}
          />
        </label>
      </header>
      {error ? <p className="notice error">{error}</p> : null}
      <ul className="list">
        {items.map((p) => (
          <li key={p.id} className="list-item">
            <div className="list-main">
              <button type="button" className="list-open" onClick={() => open(p)}>
                {p.title ? (
                  <strong className="project-title" dir="auto">
                    {p.title}
                  </strong>
                ) : null}
                <SurahLabel config={p.config} meta={new Date(p.updatedAt).toLocaleDateString()} />
                <ConfigSummary config={p.config} differs={differences(p.config)} />
              </button>
              <CaptionCopy config={p.config} />
            </div>
            <div className="list-actions">
              <button
                type="button"
                className="btn btn-quiet"
                aria-label={t("actionOn", { action: t("rename"), name: projectLabel(p, surahs, lang) })}
                title={t("rename")}
                onClick={() => setRenaming(p)}
              >
                <Icon name="pencil" size={18} />
                <span className="label-wide">{t("rename")}</span>
              </button>
              <a
                className="btn btn-quiet"
                href={`data:application/json,${encodeURIComponent(browserStore.exportProject(p))}`}
                download={`${p.name}.autoayah.json`}
                aria-label={t("actionOn", { action: t("export"), name: projectLabel(p, surahs, lang) })}
              >
                <Icon name="download" size={18} />
                <span className="label-wide">{t("export")}</span>
              </a>
              <button
                type="button"
                className="btn btn-quiet danger"
                aria-label={t("actionOn", { action: t("delete"), name: projectLabel(p, surahs, lang) })}
                onClick={() => void remove(p)}
              >
                <Icon name="trash" size={18} />
                <span className="label-wide">{t("delete")}</span>
              </button>
            </div>
          </li>
        ))}
      </ul>
      {!items.length ? (
        <Empty
          title={t("noProjects")}
          hint={t("noProjectsHint")}
          action={
            <Link className="btn btn-primary" to="/">
              {t("goToEditor")}
            </Link>
          }
        />
      ) : null}
      {renaming ? (
        <NameDialog
          title={t("rename")}
          label={t("name")}
          initial={renaming.title ?? ""}
          action={t("rename")}
          allowEmpty
          onSubmit={(name) => rename(renaming, name)}
          onClose={() => setRenaming(undefined)}
        />
      ) : null}
    </div>
  );
}
