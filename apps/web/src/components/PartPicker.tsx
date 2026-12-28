import { useTranslation } from "react-i18next";
import type { MediaTrim } from "@autoayah/core";
import { clampTrim, clockText, firstSeconds, trimOrWhole, trimText } from "../backgroundList";
import { localDigits } from "../surahs";
import "../background.css";

const STEP = 0.1;
const FIRST_OPTIONS = [5, 10, 15];

/** Picks the stretch of a video to use. Undefined means the whole clip. */
export function PartPicker({
  duration,
  value,
  onChange,
  currentTime,
  onSeek,
  lang,
}: {
  duration: number;
  value: MediaTrim | undefined;
  onChange: (trim: MediaTrim | undefined) => void;
  currentTime: number;
  onSeek: (seconds: number) => void;
  lang: string;
}) {
  const { t } = useTranslation();
  const start = value?.start ?? 0;
  const end = value?.end ?? duration;
  const used = end - start;
  const whole = Math.abs(used - Math.round(used)) < 0.05;
  const share = (x: number) => Math.min(1, Math.max(0, x / duration));
  // Thumbs sit 20px in from each end of the track, so positions are offset by the thumb radius.
  const at = (x: number) => `calc(20px + (100% - 40px) * ${share(x)})`;

  const set = (next: MediaTrim) => onChange(trimOrWhole(next, duration));
  // The last grid step below the end is the end itself, so a drag to the end reads as the whole clip.
  const snap = (v: number) => (v >= duration - STEP ? duration : v);
  const setStart = (v: number) => {
    const s = Math.min(v <= STEP ? 0 : v, end - 1);
    set({ start: s, end });
    onSeek(s);
  };
  const setEnd = (v: number) => {
    const e = Math.max(snap(v), start + 1);
    set({ start, end: e });
    onSeek(Math.max(start, e - 1));
  };

  const range = trimText({ start, end }, lang);
  const length = whole ? localDigits(Math.round(used), lang) : localDigits(Number(used.toFixed(1)), lang);

  return (
    <div className="part-picker">
      <div className="part-track" dir="ltr">
        <div className="part-rail" />
        <div className="part-fill" style={{ left: at(start), width: `calc((100% - 40px) * ${share(used)})` }} />
        <div className="part-playhead" style={{ left: at(currentTime) }} />
        <input
          type="range"
          aria-label={t("partStart")}
          aria-valuetext={clockText(start, lang)}
          min={0}
          max={duration}
          step={STEP}
          value={start}
          style={{ zIndex: start > duration / 2 ? 2 : 1 }}
          onChange={(e) => setStart(Number(e.target.value))}
        />
        <input
          type="range"
          aria-label={t("partEnd")}
          aria-valuetext={clockText(end, lang)}
          min={0}
          max={duration}
          step={STEP}
          value={Math.min(end, duration)}
          style={{ zIndex: start > duration / 2 ? 1 : 2 }}
          onChange={(e) => setEnd(Number(e.target.value))}
        />
      </div>
      <div className="part-chips">
        <button type="button" className="btn btn-quiet part-chip" aria-pressed={!value} onClick={() => onChange(undefined)}>
          {t("partWhole")}
        </button>
        {FIRST_OPTIONS.filter((n) => n < duration).map((n) => (
          <button
            key={n}
            type="button"
            className="btn btn-quiet part-chip"
            aria-pressed={!!value && value.start === 0 && Math.abs(value.end - n) < 0.05}
            onClick={() => {
              onChange(firstSeconds(n, duration));
              onSeek(0);
            }}
          >
            {t("partFirst", { n: localDigits(n, lang) })}
          </button>
        ))}
        <button
          type="button"
          className="btn btn-quiet part-chip"
          onClick={() => set({ start: currentTime, end: Math.max(end, currentTime + 1) })}
        >
          {t("partStartHere")}
        </button>
        <button type="button" className="btn btn-quiet part-chip" onClick={() => set({ start, end: currentTime })}>
          {t("partEndHere")}
        </button>
      </div>
      <p className="part-summary">
        <bdi dir="ltr">{range}</bdi> · {t("partLength", { n: length })}
      </p>
      <p className="field-hint">{t("partHint")}</p>
    </div>
  );
}
