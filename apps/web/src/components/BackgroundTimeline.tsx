import { useTranslation } from "react-i18next";
import type { BackgroundSegment } from "@autoayah/core";
import { clockText } from "../backgroundList";
import { localDigits } from "../surahs";
import "../background.css";

/** Past this many spans the strip drops its gaps and video thumbnails so it stays light. */
const MANY = 60;

/** One stretch of the video that shows one background; `from` and `duration` are in frames. */
export type TimelineSpan = { backgroundIndex: number; from: number; duration: number; fadeIn?: number };

/** The whole video as one strip, each stretch sized by how long it is on screen. Tapping a stretch jumps to it. */
export function BackgroundTimeline({
  spans,
  backgrounds,
  fps,
  totalFrames,
  currentFrame,
  lang,
  onPick,
}: {
  spans: TimelineSpan[];
  backgrounds: BackgroundSegment[];
  fps: number;
  totalFrames: number;
  currentFrame?: number;
  lang: string;
  onPick: (index: number, frame: number) => void;
}) {
  const { t } = useTranslation();
  const many = spans.length > MANY;
  const headAt = currentFrame !== undefined && totalFrames > 0 ? Math.min(100, (currentFrame / totalFrames) * 100) : undefined;

  /** A photo or video's cover; a video without a preview shows its first frame, except in long strips. */
  const thumb = (bg: BackgroundSegment | undefined, light: boolean) => {
    const media = bg?.media;
    if (!media) return null;
    if (media.previewUrl) return <img className="bg-tl-thumb" src={media.previewUrl} alt="" loading="lazy" />;
    if (!media.url) return null;
    if (bg?.type !== "video") return <img className="bg-tl-thumb" src={media.url} alt="" loading="lazy" />;
    return light ? null : <video className="bg-tl-thumb" src={media.url} preload="metadata" muted />;
  };

  return (
    <div className="bg-timeline" role="group" aria-label={t("bgTimeline")}>
      <div className={many ? "bg-tl-strip many" : "bg-tl-strip"}>
        {spans.map((s) => {
          if (s.duration <= 0) return null;
          const bg = backgrounds[s.backgroundIndex];
          const label = `${localDigits(s.backgroundIndex + 1, lang)} · ${clockText(s.from / fps, lang)}–${clockText((s.from + s.duration) / fps, lang)}`;
          const current = currentFrame !== undefined && currentFrame >= s.from && currentFrame < s.from + s.duration;
          const fill = bg?.gradient ? `linear-gradient(${bg.gradient[0]}, ${bg.gradient[1]})` : bg?.color;
          return (
            <button
              key={`${s.from}-${s.backgroundIndex}`}
              type="button"
              className="bg-tl-span"
              style={{ flexGrow: s.duration, background: fill }}
              aria-label={label}
              title={label}
              aria-current={current ? "true" : undefined}
              onClick={() => onPick(s.backgroundIndex, s.from + Math.min(s.fadeIn ?? 0, s.duration - 1))}
            >
              {thumb(bg, many)}
              <span className="bg-tl-num">{localDigits(s.backgroundIndex + 1, lang)}</span>
            </button>
          );
        })}
        {headAt !== undefined ? <div className="bg-tl-head" style={{ left: `${headAt}%` }} /> : null}
      </div>
      <div className="bg-tl-times">
        <span dir="ltr">{clockText(0, lang)}</span>
        <span dir="ltr">{clockText(totalFrames / fps, lang)}</span>
      </div>
    </div>
  );
}
