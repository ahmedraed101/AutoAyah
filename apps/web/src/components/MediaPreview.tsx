import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MediaTrim } from "@autoayah/core";
import type { MediaResult } from "../api";
import { sameTrim } from "../backgroundList";
import "../background.css";
import { Icon } from "./Icon";
import { useModal } from "./Feedback";
import { PartPicker } from "./PartPicker";

const formatDuration = (seconds: number) => {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Shows a stock or uploaded background before it is chosen. The primary button picks it and closes. */
export function MediaPreview({
  item,
  action,
  disabled,
  onPick,
  onAddAgain,
  onRemove,
  onPart,
  favourite,
  onFavourite,
  onClose,
}: {
  item: MediaResult;
  action: string;
  disabled: boolean;
  onPick: (item: MediaResult) => void;
  /** Adds another copy of the item and closes. */
  onAddAgain?: (item: MediaResult) => void;
  /** Takes the item out of the video and closes. */
  onRemove?: () => void;
  /** For an item already in the video: a changed part is applied to it instead of running the action. */
  onPart?: (item: MediaResult) => void;
  favourite?: boolean;
  onFavourite?: (item: MediaResult) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const ref = useModal();
  const [failed, setFailed] = useState(false);
  const [duration, setDuration] = useState(item.duration);
  const [trim, setTrim] = useState(item.trim);
  const [now, setNow] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const isVideo = item.type === "video";
  const showPicker = isVideo && !failed && duration !== undefined && duration >= 2;

  // Keeps a chosen part playing alone; the playhead follows the video every frame.
  useEffect(() => {
    if (!isVideo) return;
    let frame = 0;
    let shown = -1;
    const tick = () => {
      const v = videoRef.current;
      if (v) {
        if (trim && !v.paused && (v.currentTime >= trim.end || v.currentTime < trim.start)) v.currentTime = trim.start;
        if (Math.abs(v.currentTime - shown) >= 0.05) {
          shown = v.currentTime;
          setNow(shown);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isVideo, trim]);

  const partChanged = !sameTrim(trim, item.trim);

  const seek = (seconds: number) => {
    if (videoRef.current) videoRef.current.currentTime = seconds;
  };

  const pickTrim = (next: MediaTrim | undefined) => {
    setTrim(next);
    const v = videoRef.current;
    if (next && v && (v.currentTime < next.start || v.currentTime >= next.end)) v.currentTime = next.start;
  };

  /** The item with the duration and part known here; the trim key is left out when there is no part. */
  const result = (): MediaResult => {
    const next: MediaResult = { ...item, ...(duration !== undefined ? { duration } : {}) };
    delete next.trim;
    if (trim) next.trim = trim;
    return next;
  };

  return (
    <dialog
      ref={ref}
      className="modal media-preview"
      aria-label={item.attribution ?? t("previewMedia")}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={(e) => {
        // StrictMode closes and reopens the dialog on mount.
        if (!e.currentTarget.open) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-body">
        {failed ? (
          <p className="notice error">{t("previewFailed")}</p>
        ) : isVideo ? (
          <video
            ref={videoRef}
            className="media-preview-media"
            src={item.url}
            poster={item.previewUrl}
            autoPlay
            muted
            loop
            playsInline
            controls
            onError={() => setFailed(true)}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (trim && !v.paused && (v.currentTime >= trim.end || v.currentTime < trim.start)) v.currentTime = trim.start;
            }}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              setDuration((prev) => prev ?? (Number.isFinite(d) && d > 0 ? d : undefined));
            }}
          />
        ) : (
          <img className="media-preview-media" src={item.url} alt={item.attribution ?? ""} onError={() => setFailed(true)} />
        )}
        {showPicker && duration !== undefined ? <PartPicker duration={duration} value={trim} onChange={pickTrim} currentTime={now} onSeek={seek} lang={i18n.language} /> : null}
        {item.attribution ? <p className="field-hint">{item.attribution}</p> : null}
        {isVideo && duration !== undefined && !showPicker ? <p className="field-hint">{formatDuration(duration)}</p> : null}
        {item.checked === false ? <p className="notice warn">{t("uncheckedResults", { n: 1 })}</p> : null}
        <div className="modal-actions">
          {onFavourite ? (
            <button
              type="button"
              className="btn btn-quiet media-preview-icon media-preview-fav"
              aria-pressed={!!favourite}
              aria-label={favourite ? t("unfavourite") : t("favourite")}
              title={favourite ? t("unfavourite") : t("favourite")}
              onClick={() => onFavourite(result())}
            >
              <Icon name="heart" size={20} />
            </button>
          ) : null}
          {onRemove ? (
            <button
              type="button"
              className="btn btn-quiet media-preview-icon"
              aria-label={t("removeBackground")}
              title={t("removeBackground")}
              onClick={() => {
                onRemove();
                onClose();
              }}
            >
              <Icon name="trash" size={20} />
            </button>
          ) : null}
          {onRemove && onAddAgain ? (
            <button
              type="button"
              className="btn btn-quiet media-preview-icon"
              aria-label={t("addAgain")}
              title={t("addAgain")}
              onClick={() => {
                onAddAgain(result());
                onClose();
              }}
            >
              <Icon name="copy" size={20} />
            </button>
          ) : null}
          <span className="media-preview-gap" />
          {onRemove ? null : (
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              {t("close")}
            </button>
          )}
          {onAddAgain && !onRemove ? (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                onAddAgain(result());
                onClose();
              }}
            >
              {t("addAgain")}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary"
            disabled={disabled && !partChanged}
            onClick={() => {
              if (onPart && partChanged) onPart(result());
              else onPick(result());
              onClose();
            }}
          >
            {onPart && partChanged ? t("partDone") : action}
          </button>
        </div>
      </div>
    </dialog>
  );
}
