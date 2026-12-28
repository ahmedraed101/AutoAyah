import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { Job } from "@autoayah/core";
import { downloadHref, downloadName, useCaption } from "../caption";
import { Icon } from "./Icon";
import { ThumbnailDownload } from "./ThumbnailDownload";

/** First-frame JPEG from the server, cached per finished render. */
export function thumbUrl(job: Job) {
  return `/api/jobs/${job.id}/thumb?v=${encodeURIComponent(job.finishedAt ?? "")}`;
}

/** A render's first frame in its own proportions. Clicking it plays the video. */
export function VideoThumb({ job }: { job: Job }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [noImage, setNoImage] = useState(false);
  const url = job.outputUrl ?? "";
  const ratio = job.config.aspectRatio.replace(":", " / ");
  const media = /\.(mp4|webm|png)$/i.test(url);

  if (!media) return <span className="pub-thumb pub-thumb-empty" style={{ aspectRatio: ratio }} aria-hidden="true" />;
  return (
    <>
      <button type="button" className="pub-thumb" style={{ aspectRatio: ratio }} aria-label={t("playVideo")} onClick={() => setOpen(true)}>
        {noImage ? null : (
          <img src={thumbUrl(job)} alt="" loading="lazy" decoding="async" onError={() => setNoImage(true)} />
        )}
        <Icon name="play" size={18} />
      </button>
      {open ? <VideoSheet job={job} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Plays one render over the page; Escape or a click on the backdrop closes it. */
export function VideoSheet({ job, onClose }: { job: Job; onClose: () => void }) {
  const { t } = useTranslation();
  const caption = useCaption(job.config);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const url = job.outputUrl ?? "";
  return createPortal(
    <div
      className="sheet-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet sheet-video" role="dialog" aria-modal="true" aria-label={caption.title}>
        <div className="sheet-head">
          <strong className="sheet-title" dir="auto">
            {caption.title}
          </strong>
          <button type="button" className="icon-btn" aria-label={t("close")} onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        {/\.(mp4|webm)$/i.test(url) ? <video src={url} controls autoPlay playsInline /> : null}
        {url.toLowerCase().endsWith(".png") ? <img src={url} alt="" /> : null}
        {url ? (
          <div className="btn-row">
            <a
              className="btn btn-quiet accent"
              href={downloadHref(url, downloadName(caption.title, url))}
              download={downloadName(caption.title, url)}
            >
              <Icon name="download" size={18} />
              {t("download")}
            </a>
            <ThumbnailDownload job={job} label />
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
