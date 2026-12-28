import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { MediaResult } from "../api";
import { useModal } from "./Feedback";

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
  onClose,
}: {
  item: MediaResult;
  action: string;
  disabled: boolean;
  onPick: () => void;
  /** Adds another copy of the item and closes. */
  onAddAgain?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const ref = useModal();
  const [failed, setFailed] = useState(false);
  const isVideo = item.type === "video";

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
            className="media-preview-media"
            src={item.url}
            poster={item.previewUrl}
            autoPlay
            muted
            loop
            playsInline
            controls
            onError={() => setFailed(true)}
          />
        ) : (
          <img className="media-preview-media" src={item.url} alt={item.attribution ?? ""} onError={() => setFailed(true)} />
        )}
        {item.attribution ? <p className="field-hint">{item.attribution}</p> : null}
        {isVideo && item.duration ? <p className="field-hint">{formatDuration(item.duration)}</p> : null}
        {item.checked === false ? <p className="notice warn">{t("uncheckedResults", { n: 1 })}</p> : null}
        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            {t("close")}
          </button>
          {onAddAgain ? (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                onAddAgain();
                onClose();
              }}
            >
              {t("addAgain")}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary"
            disabled={disabled}
            onClick={() => {
              onPick();
              onClose();
            }}
          >
            {action}
          </button>
        </div>
      </div>
    </dialog>
  );
}
