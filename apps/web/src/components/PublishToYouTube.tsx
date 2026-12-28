import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { Job } from "@autoayah/core";
import { api, thumbnailUrl } from "../api";
import { useCaption } from "../caption";
import { Icon } from "./Icon";
import { ThumbnailDownload } from "./ThumbnailDownload";
import { useEditor } from "../store";
import { noteThumbnailFixed, startUpload, useUploadState } from "../youtubeUploads";

type Privacy = "unlisted" | "private" | "public";

/** The last chosen privacy sticks, so the next publish starts where the last one ended. */
const storedPrivacy = (): Privacy => {
  const value = localStorage.getItem("aa-yt-privacy");
  return value === "private" || value === "public" ? value : "unlisted";
};

/** YouTube's keyword field takes one list; the sheet shows it as chips and edits it as text. */
const splitKeywords = (value: string) =>
  value
    .split(/[,\n]+/)
    .map((keyword) => keyword.trim())
    .filter(Boolean);

const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(rest).padStart(2, "0")}` : `${m}:${String(rest).padStart(2, "0")}`;
};

const aspectRatio = (ratio: Job["config"]["aspectRatio"]) => (ratio === "9:16" ? "9 / 16" : ratio === "1:1" ? "1 / 1" : "16 / 9");

type Draft = {
  title: string;
  description: string;
  keywords: string;
  privacy: Privacy;
  /** The second the thumbnail is taken from; undefined until the sheet has worked out the first ayah. */
  at?: number;
};

/**
 * Publishes a finished render to the connected channel, wherever a finished video appears. The sheet shows
 * the thumbnail the upload will really send next to the title, description and keywords — the same things to
 * check before posting — and the frame can be nudged until it is the one worth showing. The upload itself
 * runs in the background, so this button shows its progress and its outcome, including a thumbnail YouTube
 * refused. A video already on the channel gets the frame preview and a repair action instead.
 */
export function PublishToYouTube({ job, onDone, youtubeUrl }: { job: Job; onDone?: () => void; youtubeUrl?: string }) {
  const { t } = useTranslation();
  const { appConfig, setAppConfig } = useEditor();
  const caption = useCaption(job.config);
  const upload = useUploadState(job.id);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [first, setFirst] = useState<{ at: number; duration: number }>();
  const [fixing, setFixing] = useState(false);
  const [fixed, setFixed] = useState(false);
  const [fixError, setFixError] = useState<string>();
  const [quota, setQuota] = useState<Awaited<ReturnType<typeof api.youtubeQuota>>>();
  const announced = useRef(false);
  const uploading = Boolean(upload && !upload.done);
  /** The video is on the channel: from this session's upload, or from the row's own published link. */
  const link = upload?.url ?? youtubeUrl;
  const thumbnailError = upload?.thumbnailError;
  /** YouTube's raw error text is for developers; whoever is publishing needs what to do next. */
  const humanUploadError = (raw?: string) => {
    if (!raw) return undefined;
    if (raw.includes("uploadLimitExceeded") || raw.includes("quotaExceeded")) return t("uploadLimitHint");
    return raw;
  };
  const humanThumbError = (raw?: string) => {
    if (!raw) return undefined;
    if (raw.includes("videoNotFound")) return t("thumbnailStillProcessing");
    if (raw.includes("authError")) return t("thumbnailReconnect");
    return raw;
  };

  useEffect(() => {
    if (!open) return;
    sheetRef.current?.querySelector<HTMLElement>("input, button")?.focus();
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

  // A failed upload may mean Google ended the sign-in: re-read the config so the button can offer a reconnect.
  useEffect(() => {
    if (!upload?.error) return;
    void api.config().then(setAppConfig).catch(() => undefined);
  }, [upload?.error, setAppConfig]);

  // The frame the sheet opens on is the app's own "jump to the first ayah" — asked of the server, so the
  // preview and the upload can never disagree about it.
  useEffect(() => {
    if (!open) return;
    let live = true;
    setFixed(false);
    setFixError(undefined);
    void api
      .youtubeThumbnailTime(job.id)
      .then((frame) => {
        if (!live) return;
        setFirst(frame);
        setDraft((d) => (d ? { ...d, at: frame.at } : d));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, job.id]);

  // How much of today's YouTube quota this server has spent, so the sheet can say what still fits.
  useEffect(() => {
    if (!open) return;
    let live = true;
    void api
      .youtubeQuota()
      .then((q) => {
        if (live) setQuota(q);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open]);

  // An open sheet stays up even if the refreshed config says the sign-in ended, so its error is not lost.
  if (!appConfig || (!appConfig.youtubeConnected && !open))
    return (
      <>
        <Link to="/settings" className="btn btn-quiet">
          {appConfig?.youtubeExpired ? t("youtubeReconnect") : t("youtubeConnect")}
        </Link>
        {upload?.error ? (
          <p className="notice error" aria-live="polite">
            {humanUploadError(upload.error)}
          </p>
        ) : null}
      </>
    );

  if (uploading)
    return (
      <button type="button" className="btn btn-quiet" disabled>
        {t("publishing")} {Math.round((upload?.progress ?? 0) * 100)}%
      </button>
    );

  const start = () => {
    setDraft({
      title: caption.title,
      description: caption.text,
      keywords: caption.keywords.join(", "),
      privacy: storedPrivacy(),
      at: first?.at,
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
      tags: splitKeywords(draft.keywords).slice(0, 30),
      privacyStatus: draft.privacy,
      thumbnailAt: draft.at,
    });
  };

  const fixThumbnail = () => {
    if (!draft) return;
    setFixing(true);
    setFixError(undefined);
    void api
      .youtubeSetThumbnail({ jobId: job.id, at: draft.at })
      .then(() => {
        noteThumbnailFixed(job.id);
        setFixed(true);
        onDone?.();
      })
      .catch((e: Error) => {
        setFixError(e.message);
        void api.config().then(setAppConfig).catch(() => undefined);
      })
      .finally(() => setFixing(false));
  };

  const nudge = (delta: number) =>
    setDraft((d) => {
      if (!d) return d;
      const ceiling = first?.duration ? Math.max(0, first.duration - 0.1) : 6 * 60 * 60;
      const current = d.at ?? first?.at ?? 0;
      return { ...d, at: Math.max(0, Math.min(ceiling, current + delta)) };
    });

  const keywords = splitKeywords(draft?.keywords ?? "");
  const at = draft?.at;

  const sheet =
    open && draft
      ? createPortal(
            <div
              className="sheet-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget) setOpen(false);
              }}
            >
              <div
                className={`sheet ${link ? "sheet-narrow" : "sheet-wide"}`}
                role="dialog"
                aria-modal="true"
                aria-label={link ? t("fixThumbnail") : t("publishToYouTube")}
                ref={sheetRef}
              >
                <div className="sheet-head">
                  <strong>{link ? t("fixThumbnail") : t("publishToYouTube")}</strong>
                  <button type="button" className="icon-btn" aria-label={t("close")} onClick={() => setOpen(false)}>
                    <Icon name="close" size={18} />
                  </button>
                </div>
                <div className={link ? "publish-single" : "publish-grid"}>
                  <aside className="yt-preview">
                    <div className="yt-thumb" style={{ aspectRatio: aspectRatio(job.config.aspectRatio) }}>
                      <img src={thumbnailUrl(job.id, at)} alt="" />
                      {first?.duration ? <span className="yt-duration">{clock(first.duration)}</span> : null}
                    </div>
                    <div className="yt-frames">
                      <button type="button" className="btn btn-quiet btn-tiny" onClick={() => nudge(-2)} aria-label="-2s">
                        <Icon name="minus" size={13} />2s
                      </button>
                      <button
                        type="button"
                        className="btn btn-quiet btn-tiny"
                        onClick={() => setDraft({ ...draft, at: first?.at })}
                        disabled={first == null || at === first.at}
                      >
                        {t("firstAyah")}
                      </button>
                      <button type="button" className="btn btn-quiet btn-tiny" onClick={() => nudge(2)} aria-label="+2s">
                        <Icon name="plus" size={13} />2s
                      </button>
                      <span className="yt-at">{at == null ? "…" : `${at.toFixed(2)}s`}</span>
                    </div>
                    <div className="btn-row">
                      <ThumbnailDownload job={job} label at={at} />
                    </div>
                    <div className="yt-meta">
                      <strong className="yt-title" dir="auto">
                        {draft.title || caption.title}
                      </strong>
                      <span className="yt-channel">{appConfig.youtubeChannel ?? t("yourChannel")}</span>
                      <p className="yt-desc" dir="auto">
                        {draft.description}
                      </p>
                      <div className="yt-chips">
                        {keywords.slice(0, 8).map((keyword) => (
                          <span className="chip" key={keyword}>
                            {keyword}
                          </span>
                        ))}
                        {keywords.length > 8 ? <span className="chip">+{keywords.length - 8}</span> : null}
                      </div>
                    </div>
                    <p className="field-hint">{t("thumbnailFromVideo")}</p>
                  </aside>
                  <div className="fields">
                    {link ? (
                      <>
                        <p className="notice ok" aria-live="polite">
                          {t("publishedVideoOk")}
                        </p>
                        {thumbnailError ? (
                          <p className="notice warn" aria-live="polite">
                            {humanThumbError(thumbnailError)}
                          </p>
                        ) : null}
                        {fixError ? (
                          <p className="notice error" aria-live="polite">
                            {humanThumbError(fixError)}
                          </p>
                        ) : null}
                        {fixed ? (
                          <p className="notice" aria-live="polite">
                            {t("thumbnailSet")}
                          </p>
                        ) : null}
                        <p className="field-hint">{t("fixThumbnailHint")}</p>
                        <div className="btn-row">
                          <button type="button" className="btn btn-primary" disabled={fixing} onClick={fixThumbnail}>
                            {fixing ? t("savingThumbnail") : t("setThumbnail")}
                          </button>
                          <a className="btn btn-quiet" href={link} target="_blank" rel="noreferrer">
                            {t("openOnYouTube")}
                          </a>
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="field-hint">
                          {appConfig.youtubeChannel ? t("uploadingTo", { channel: appConfig.youtubeChannel }) : t("uploadingToYourChannel")}
                        </p>
                        {upload?.error ? (
                          <p className="notice error" aria-live="polite">
                            {humanUploadError(upload.error)}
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
                            rows={3}
                            maxLength={5000}
                            autoComplete="off"
                            value={draft.description}
                            onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                          />
                        </label>
                        <label className="field">
                          <span className="field-label">{t("keywords")}</span>
                          <textarea
                            dir="auto"
                            rows={2}
                            autoComplete="off"
                            value={draft.keywords}
                            onChange={(e) => setDraft({ ...draft, keywords: e.target.value })}
                          />
                          <span className="field-hint">{t("keywordsHint")}</span>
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
                        {quota?.enabled ? (
                          <p className={`notice${quota.uploadsLeft <= 1 ? " warn" : ""}`} aria-live="polite">
                            {t("quotaToday", {
                              uploads: quota.todayUploads,
                              left: quota.uploadsLeft,
                              time: new Date(quota.resetsAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }),
                            })}
                          </p>
                        ) : null}
                        {quota?.enabled && quota.limitHitAt ? (
                          <p className="notice warn" aria-live="polite">
                            {t("uploadLimitHint")}
                          </p>
                        ) : null}
                        <div className="btn-row">
                          <button type="button" className="btn btn-primary" disabled={!draft.title.trim()} onClick={publish}>
                            {t("publish")}
                          </button>
                          <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)}>
                            {t("cancel")}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
      : null;

  if (link)
    return (
      <>
        <a className="btn btn-quiet accent" href={link} target="_blank" rel="noreferrer">
          <Icon name="check" size={18} />
          {t("publishedShort")}
        </a>
        <button
          type="button"
          className={`btn btn-quiet${thumbnailError ? " danger" : ""}`}
          onClick={start}
          title={t("fixThumbnail")}
          aria-label={t("fixThumbnail")}
        >
          <Icon name="upload" size={18} />
        </button>
        {sheet}
      </>
    );

  return (
    <>
      <button
        type="button"
        className={`btn btn-quiet${upload?.error ? " danger" : ""}`}
        onClick={start}
        title={upload?.error ? humanUploadError(upload.error) : undefined}
      >
        {upload?.error ? t("publishFailed") : t("publishToYouTube")}
      </button>
      {sheet}
    </>
  );
}
