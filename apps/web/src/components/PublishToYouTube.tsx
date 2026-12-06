import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { Job } from "@autoayah/core";
import { useCaption } from "../caption";
import { Icon } from "./Icon";
import { useEditor } from "../store";
import { startUpload, useUploadState } from "../youtubeUploads";

type Privacy = "unlisted" | "private" | "public";

/** The last chosen privacy sticks, so the next publish starts where the last one ended. */
const storedPrivacy = (): Privacy => {
  const value = localStorage.getItem("aa-yt-privacy");
  return value === "private" || value === "public" ? value : "unlisted";
};

/**
 * Publishes a finished render to the connected channel, wherever a finished video appears. The modal only
 * collects the details: publishing itself runs in the background, and this button shows its progress and
 * result — "Publishing… NN%" while it runs, the watch link once it is up.
 */
export function PublishToYouTube({ job, onDone }: { job: Job; onDone?: () => void }) {
  const { t } = useTranslation();
  const { appConfig } = useEditor();
  const caption = useCaption(job.config);
  const upload = useUploadState(job.id);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ title: string; description: string; tags: string; privacy: Privacy }>();
  const announced = useRef(false);
  const uploading = Boolean(upload && !upload.done);

  useEffect(() => {
    if (!open) return;
    sheetRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // The moment the background upload lands, the row hears about it: the tick shows next to the button.
  useEffect(() => {
    if (upload?.done && upload.url && !announced.current) {
      announced.current = true;
      onDone?.();
    }
  }, [upload?.done, upload?.url, onDone]);

  if (!appConfig?.youtubeConnected)
    return (
      <Link to="/settings" className="btn btn-quiet">
        {t("youtubeConnect")}
      </Link>
    );

  if (uploading)
    return (
      <button type="button" className="btn btn-quiet" disabled>
        {t("publishing")} {Math.round((upload?.progress ?? 0) * 100)}%
      </button>
    );

  if (upload?.done && upload.url)
    return (
      <a className="btn btn-quiet accent" href={upload.url} target="_blank" rel="noreferrer">
        <Icon name="check" size={18} />
        {t("publishedShort")}
      </a>
    );

  const start = () => {
    setDraft({
      title: caption.title,
      description: caption.text,
      tags: caption.tags.map((tag) => tag.replace(/^#/, "")).join(", "),
      privacy: storedPrivacy(),
    });
    setOpen(true);
  };

  const publish = () => {
    if (!draft || !draft.title.trim()) return;
    localStorage.setItem("aa-yt-privacy", draft.privacy);
    setOpen(false);
    startUpload(job.id, {
      title: draft.title.trim(),
      description: draft.description,
      tags: draft.tags
        .split(/[\s,]+/)
        .map((tag) => tag.replace(/^#/, "").trim())
        .filter(Boolean)
        .slice(0, 30),
      privacyStatus: draft.privacy,
    });
  };

  return (
    <>
      <button type="button" className={`btn btn-quiet${upload?.error ? " danger" : ""}`} onClick={start}>
        {upload?.error ? t("publishFailed") : t("publishToYouTube")}
      </button>
      {open && draft
        ? createPortal(
            <div
              className="sheet-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget) setOpen(false);
              }}
            >
              <div className="sheet" role="dialog" aria-modal="true" aria-label={t("publishToYouTube")} ref={sheetRef}>
                <div className="sheet-head">
                  <strong>{t("publishToYouTube")}</strong>
                  <button type="button" className="icon-btn" aria-label={t("close")} onClick={() => setOpen(false)}>
                    <Icon name="close" size={18} />
                  </button>
                </div>
                <div className="fields">
                  <p className="field-hint">
                    {appConfig.youtubeChannel
                      ? t("uploadingTo", { channel: appConfig.youtubeChannel })
                      : t("uploadingToYourChannel")}
                  </p>
                  {upload?.error ? (
                    <p className="notice error" aria-live="polite">
                      {upload.error}
                    </p>
                  ) : null}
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
                  <div className="btn-row">
                    <button type="button" className="btn btn-primary" disabled={!draft.title.trim()} onClick={publish}>
                      {t("publish")}
                    </button>
                    <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)}>
                      {t("cancel")}
                    </button>
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
