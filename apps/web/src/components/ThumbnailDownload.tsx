import { useTranslation } from "react-i18next";
import type { Job } from "@autoayah/core";
import { thumbnailHref, thumbnailName, useCaption } from "../caption";
import { Icon } from "./Icon";

/** Saves a finished video's full-size frame as a JPEG: the first ayah, or the `at` second when one was previewed. */
export function ThumbnailDownload({ job, label, at }: { job: Job; label?: boolean; at?: number }) {
  const { t } = useTranslation();
  const caption = useCaption(job.config);
  if (job.status !== "done" || !/\.(mp4|webm)$/i.test(job.outputUrl ?? "")) return null;
  return (
    <a
      className="btn btn-quiet"
      href={thumbnailHref(job.id, caption.title, at)}
      download={thumbnailName(caption.title)}
      title={t("downloadThumbnail")}
      aria-label={t("downloadThumbnail")}
    >
      <Icon name="image" size={18} />
      {label ? t("thumbnail") : null}
    </a>
  );
}
