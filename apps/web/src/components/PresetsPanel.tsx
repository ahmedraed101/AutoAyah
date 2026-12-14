import { useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { presetSettings, type Preset } from "@autoayah/core";
import { savedItems } from "../savedItems";
import { EditorStoreContext, editorStore, takeSnapshot, useEditor } from "../store";
import { undoTo } from "../undo";
import { showToast } from "./Feedback";
import { Icon } from "./Icon";
import { NameDialog } from "./NameDialog";

/** Presets for the video in the store this panel sits in: the open editor, or the automation template. */
export function PresetsPanel() {
  const { t } = useTranslation();
  const editor = useEditor();
  const { config, missing, appConfig, applyPreset } = editor;
  const scoped = useContext(EditorStoreContext) ?? editorStore;
  const items = savedItems(appConfig?.storageMode);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const reloads = useRef(0);
  const [saving, setSaving] = useState(false);
  const [renaming, setRenaming] = useState<Preset>();

  /** Only the latest reload may update the list, so an older slow response never wins. */
  const reload = () => {
    const mine = ++reloads.current;
    return items
      .listPresets()
      .then((list) => {
        if (mine !== reloads.current) return;
        setPresets(list);
        setError(undefined);
      })
      .catch((e: Error) => {
        if (mine === reloads.current) setError(e.message);
      });
  };

  useEffect(() => {
    if (appConfig) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appConfig?.storageMode]);

  /** One change to a row. Reloads afterwards, since changing the default affects other rows. */
  const change = async (job: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await job();
    } catch (e) {
      showToast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
      await reload();
    }
  };

  const apply = (p: Preset) => {
    const snapshot = takeSnapshot(editor);
    if (!applyPreset(p.settings)) {
      showToast(scoped.getState().configError ?? "", { error: true });
      return;
    }
    showToast(t("presetApplied", { name: p.name }), { undo: () => undoTo(scoped, snapshot) });
  };

  const saveNew = async (name: string, isDefault: boolean) => {
    const current = scoped.getState();
    const p = await items.createPreset({ name, isDefault, settings: presetSettings(current.config, !current.missing.reciter) });
    showToast(t("presetSaved", { name: p.name }));
    await reload();
  };

  const update = (p: Preset) =>
    change(async () => {
      await items.putPreset({ ...p, settings: presetSettings(config, !missing.reciter), updatedAt: new Date().toISOString() });
      showToast(t("presetUpdated", { name: p.name }), {
        undo: async () => {
          await items.putPreset(p);
          await reload();
        },
      });
    });

  const rename = async (p: Preset, name: string) => {
    await items.putPreset({ ...p, name, updatedAt: new Date().toISOString() });
    await reload();
  };

  const toggleDefault = (p: Preset) => change(() => items.putPreset({ ...p, isDefault: !p.isDefault }));

  const remove = (p: Preset) =>
    change(async () => {
      await items.deletePreset(p.id);
      showToast(t("presetDeleted", { name: p.name }), {
        undo: async () => {
          await items.putPreset(p);
          await reload();
        },
      });
    });

  return (
    <div className="fields presets">
      <p className="field-hint">{t("presetsHint")}</p>
      <button type="button" className="btn btn-quiet preset-wide" onClick={() => setSaving(true)}>
        <Icon name="save" size={18} />
        {t("savePreset")}
      </button>
      {error ? <p className="notice error">{error}</p> : null}
      {presets.length ? (
        <ul className="preset-list">
          {presets.map((p) => {
            return (
              <li key={p.id} className="preset-row">
                <div className="preset-top">
                  <span className="preset-name" dir="auto">
                    {p.name}
                  </span>
                  {p.isDefault ? <span className="pill">{t("presetDefault")}</span> : null}
                  <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => apply(p)}>
                    {t("applyPreset")}
                  </button>
                </div>
                <div className="preset-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t("updatePreset")}
                    title={t("updatePreset")}
                    disabled={busy}
                    onClick={() => void update(p)}
                  >
                    <Icon name="save" size={18} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t("rename")}
                    title={t("rename")}
                    disabled={busy}
                    onClick={() => setRenaming(p)}
                  >
                    <Icon name="pencil" size={18} />
                  </button>
                  <button
                    type="button"
                    className={p.isDefault ? "icon-btn is-on" : "icon-btn"}
                    aria-pressed={p.isDefault}
                    aria-label={p.isDefault ? t("removeDefault") : t("makeDefault")}
                    title={p.isDefault ? t("removeDefault") : t("makeDefault")}
                    disabled={busy}
                    onClick={() => void toggleDefault(p)}
                  >
                    <Icon name="star" size={18} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger"
                    aria-label={t("delete")}
                    title={t("delete")}
                    disabled={busy}
                    onClick={() => void remove(p)}
                  >
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="field-hint">{t("noPresets")}</p>
      )}
      {saving ? (
        <NameDialog
          title={t("savePreset")}
          label={t("presetName")}
          action={t("save")}
          checkbox={t("makeDefault")}
          onSubmit={saveNew}
          onClose={() => setSaving(false)}
        />
      ) : null}
      {renaming ? (
        <NameDialog
          title={t("rename")}
          label={t("presetName")}
          initial={renaming.name}
          action={t("rename")}
          onSubmit={(name) => rename(renaming, name)}
          onClose={() => setRenaming(undefined)}
        />
      ) : null}
    </div>
  );
}
