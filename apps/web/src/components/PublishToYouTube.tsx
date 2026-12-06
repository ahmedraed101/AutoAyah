import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { Job } from "@autoayah/core";
import { api } from "../api";
import { useCaption } from "../caption";
import { Icon } from "./Icon";
import { useEditor } from "../store";

type Privacy = "unlisted" | "private" | "public";

/** The last chosen privacy sticks, so the next publish starts where the last one ended. */
const storedPrivacy = (): Privacy => {
  const value = localStorage.getItem("aa-yt-privacy");
  return value === "private" || value === "public" ? value : "unlisted";
};

/**
 * Publishes a finished render to the connected channel, wherever a finished video appears.
 * On success the platform tick shows up with the real watch link.
 */
export function PublishToYouTube({ job, onDone }: { job: Job; onDone?: () => void }) {
  const { t } = useTranslation();
  const { appConfig } = useEditor();
  const caption = useCaption(job.config);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ title: string; description: string; tags: string; privacy: Privacy }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [watchUrl, setWatchUrl] = useState<string>();

  useEffect(() => {
    if (!open) return;
    sheetRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy]);

  if (!appConfig?.youtubeConnected)
    return (
      <Link to="/settings" className="btn btn-quiet">
        {t("youtubeConnect")}
      </Link>
    );

  const start = () => {
    setError(undefined);
    setWatchUrl(undefined);
    setDraft({
      title: caption.title,
      description: caption.text,
      tags: caption.tags.map((tag) => tag.replace(/^#/, "")).join(", "),
      privacy: storedPrivacy(),
    });
    setOpen(true);
  };

  const publish = async () => {
    if (!draft) return;
    setBusy(true);
    setError(undefined);
    try {
      const upload = await api.youtubeUpload({
        jobId: job.id,
        title: draft.title.trim(),
        description: draft.description,
        tags: draft.tags
          .split(/[\s,]+/)
          .map((tag) => tag.replace(/^#/, "").trim())
          .filter(Boolean)
          .slice(0, 30),
        privacyStatus: draft.privacy,
      });
      localStorage.setItem("aa-yt-privacy", draft.privacy);
      setWatchUrl(upload.url ?? undefined);
      onDone?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="btn btn-quiet" onClick={start}>
        {t("publishToYouTube")}
      </button>
      {open && draft
        ? createPortal(
            <div
              className="sheet-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget && !busy) setOpen(false);
              }}
            >
              <div className="sheet" role="dialog" aria-modal="true" aria-label={t("publishToYouTube")} ref={sheetRef}>
                <div className="sheet-head">
                  <strong>{t("publishToYouTube")}</strong>
                  <button type="button" className="icon-btn" aria-label={t("close")} disabled={busy} onClick={() => setOpen(false)}>
                    <Icon name="close" size={18} />
                  </button>
                </div>
                {watchUrl ? (
                  <div className="publish-done">
                    <Icon name="check" size={22} />
                    <div>
                      <strong>{t("publishDone")}</strong>
                      <a href={watchUrl} target="_blank" rel="noreferrer">
                        {t("watchOnYouTube")}
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="fields">
                    <p className="field-hint">
                      {appConfig.youtubeChannel
                        ? t("uploadingTo", { channel: appConfig.youtubeChannel })
                        : t("uploadingToYourChannel")}
                    </p>
                    <label className="field">
                      <span className="field-label">{t("title")}</span>
                      <input
                        dir="auto"
                        maxLength={100}
                        autoComplete="off"
                        value={draft.title}
                        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("description")}</span>
                      <textarea
                        dir="auto"
                        rows={4}
                        maxLength={5000}
                        autoComplete="off"
                        value={draft.description}
                        onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("tags")}</span>
                      <input dir="auto" autoComplete="off" value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("privacy")}</span>
                      <span className="select">
                        <select value={draft.privacy} onChange={(e) => setDraft({ ...draft, privacy: e.target.value as Privacy })}>
                          <option value="unlisted">{t("unlisted")}</option>
                          <option value="private">{t("private")}</option>
                          <option value="public">{t("public")}</option>
                        </select>
                      </span>
                    </label>
                    {error ? <p className="notice error" aria-live="polite">{error}</p> : null}
                    <div className="btn-row">
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy || !draft.title.trim()}
                        onClick={() => void publish()}
                      >
                        {busy ? t("publishing") : t("publish")}
                      </button>
                      <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setOpen(false)}>
                        {t("cancel")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
