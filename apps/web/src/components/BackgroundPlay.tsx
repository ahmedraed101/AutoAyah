import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { clipSegments, spansSurahs, type BackgroundPlay as Play, type BackgroundSegment, type VideoConfig } from "@autoayah/core";
import { localDigits, surahTitle, useSurahs } from "../surahs";
import { Select, Stepper } from "./controls";

type Range = { start: number; end: number };

const order = (key: string) => {
  const [surah = 0, ayah = 0] = key.split(":").map(Number);
  return surah * 1000 + ayah;
};

const digits = (n: number, lang: string, pad = 1) =>
  lang === "ar" ? n.toLocaleString("ar-EG", { minimumIntegerDigits: pad, useGrouping: false }) : String(n).padStart(pad, "0");

const clock = (sec: number, lang: string) => {
  const s = Math.round(sec);
  return `${digits(Math.floor(s / 60), lang)}:${digits(s % 60, lang, 2)}`;
};

/** Every "surah:ayah" of the video, in order. */
function ayahKeys(config: VideoConfig): string[] {
  return clipSegments(config).flatMap((s) => Array.from({ length: s.to - s.from + 1 }, (_, i) => `${s.surah}:${s.from + i}`));
}

/** When a background is on screen, e.g. "0:00–0:05 0:17–0:22 +1". */
export function PlayTimes({ ranges, lang }: { ranges: Range[]; lang: string }) {
  const { t } = useTranslation();
  if (!ranges.length) return <span className="bg-times">{t("playNotShown")}</span>;
  return (
    <span className="bg-times" dir="ltr">
      {ranges.slice(0, 2).map((r) => (
        <span key={r.start}>{`${clock(r.start, lang)}–${clock(r.end, lang)}`}</span>
      ))}
      {ranges.length > 2 ? <span>+{localDigits(ranges.length - 2, lang)}</span> : null}
    </span>
  );
}

/** The timing line of one background row: in turn, first seconds, whole clip or with chosen ayat. */
export function BackgroundPlay({
  n,
  config,
  background,
  lang,
  selectedAyah,
  cut,
  onChange,
  children,
}: {
  n: string;
  config: VideoConfig;
  background: BackgroundSegment;
  lang: string;
  selectedAyah?: string;
  /** The whole clip was asked for, but there is not enough time for it. */
  cut: boolean;
  onChange: (play: Play | undefined) => void;
  /** Shown at the end of the line. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const surahs = useSurahs();
  const play = background.play;
  const video = background.type === "video";
  const keys = useMemo(() => ayahKeys(config), [config]);
  const named = spansSurahs(config);
  const label = (key: string, withSurah: boolean) => {
    const [surah = 0, ayah = 0] = key.split(":").map(Number);
    return `${withSurah ? `${surahTitle(surahs, surah, lang)} ` : ""}${localDigits(ayah, lang)}`;
  };
  const optionsFor = (value: string) => (keys.includes(value) ? keys : [...keys, value].sort((a, b) => order(a) - order(b)));

  const pick = (which: "from" | "to", key: string) => {
    if (play?.kind !== "ayah") return;
    let from = which === "from" ? key : play.from;
    let to = which === "to" ? key : play.to;
    if (order(from) > order(to)) {
      if (which === "from") to = from;
      else from = to;
    }
    onChange({ kind: "ayah", from, to });
  };

  const wide = named || (play?.kind === "ayah" && !(keys.includes(play.from) && keys.includes(play.to)));

  const choose = (kind: string) => {
    if (kind === "") onChange(undefined);
    else if (kind === "seconds") onChange({ kind: "seconds", seconds: 5 });
    else if (kind === "end") onChange({ kind: "end" });
    else {
      const first = selectedAyah && keys.includes(selectedAyah) ? selectedAyah : (keys[0] ?? `${config.surah}:${config.from}`);
      onChange({ kind: "ayah", from: first, to: first });
    }
  };

  const ayahMissing = play?.kind === "ayah" && !keys.some((k) => order(k) >= order(play.from) && order(k) <= order(play.to));
  return (
    <div className={`bg-play${wide ? " named" : ""}`}>
      <Select aria-label={t("playWhen", { n })} value={play?.kind ?? ""} onChange={(e) => choose(e.target.value)}>
        <option value="">{t("playInTurn")}</option>
        <option value="seconds">{t(video ? "playFirstSeconds" : "playSetSeconds")}</option>
        {video || play?.kind === "end" ? <option value="end">{t("playWhole")}</option> : null}
        <option value="ayah">{t("playWithAyah")}</option>
      </Select>
      {play?.kind === "seconds" ? (
        <Stepper label={t("playSeconds")} value={play.seconds} min={1} max={600} onChange={(seconds) => onChange({ kind: "seconds", seconds })} />
      ) : null}
      {play?.kind === "ayah" ? (
        <>
          <Select aria-label={t("playFrom")} value={play.from} onChange={(e) => pick("from", e.target.value)}>
            {optionsFor(play.from).map((k) => (
              <option key={k} value={k}>
                {label(k, named || !keys.includes(k))}
              </option>
            ))}
          </Select>
          <span className="bg-play-to">{t("playTo")}</span>
          <Select aria-label={t("playToAyah")} value={play.to} onChange={(e) => pick("to", e.target.value)}>
            {optionsFor(play.to).map((k) => (
              <option key={k} value={k}>
                {label(k, named || !keys.includes(k))}
              </option>
            ))}
          </Select>
        </>
      ) : null}
      {children}
      {ayahMissing ? <p className="bg-play-hint">{t("playAyahMissing")}</p> : null}
      {cut ? <p className="bg-play-hint">{t("playCut")}</p> : null}
    </div>
  );
}
