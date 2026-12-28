import { useTranslation } from "react-i18next";
import {
  ayahKey,
  phraseBreaks,
  translationBreaks,
  translationWords,
  type PhraseOverride,
  type ResolvedAyah,
  type VideoConfig,
} from "@autoayah/core";
import { moveTranslationBreak, toggleBreak } from "../phraseEdit";

/** Phrase breaks of one ayah: tap an Arabic word to start or join a phrase, tap a translation word to move its break. */
export function PhraseEditor({
  ayah,
  config,
  onChange,
  onSeek,
}: {
  ayah: ResolvedAyah;
  config: VideoConfig;
  onChange: (next: PhraseOverride | null) => void;
  onSeek?: (wordIndex: number) => void;
}) {
  const { t } = useTranslation();
  const cfg: VideoConfig = { ...config, export: "mp4" };
  const words = ayah.words ?? ayah.text.trim().split(/\s+/);
  const n = words.length;
  const breaks = phraseBreaks(ayah, cfg);
  const tBreaks = translationBreaks(ayah, cfg);
  const tWords = ayah.translation ? translationWords(ayah.translation) : [];
  const starts = [0, ...breaks, n];
  const tStarts = tBreaks ? [0, ...tBreaks, tWords.length] : null;
  const canMoveTranslation = tBreaks !== null && breaks.length > 0 && Boolean(config.translation);
  const overridden = config.phrases?.[ayahKey(ayah.surah ?? config.surah, ayah.number)] != null;

  const toggleWord = (k: number) => {
    onSeek?.(k);
    onChange({ words: toggleBreak(breaks, k, n) });
  };

  const moveTranslation = (k: number) => {
    if (!canMoveTranslation || !config.translation || !tBreaks) return;
    const moved = moveTranslationBreak(tBreaks, k, tWords.length);
    if (!moved) return;
    onSeek?.(breaks[moved.index]!);
    onChange({ words: breaks, translation: { id: config.translation, breaks: moved.breaks } });
  };

  return (
    <div className="phrase-editor">
      <div className="phrase-head">
        <strong>{t("ayahN", { n: ayah.number })}</strong>
        {overridden ? (
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => onChange(null)}>
            {t("phraseAuto")}
          </button>
        ) : null}
      </div>
      <p className="field-hint">{t("phraseEditorHint")}</p>
      <ul className="phrase-list">
        {starts.slice(0, -1).map((from, i) => (
          <li key={from} className="phrase-row">
            <div className="phrase-ar" dir="rtl" lang="ar">
              {words.slice(from, starts[i + 1]).map((w, j) => {
                const k = from + j;
                return (
                  <button
                    key={k}
                    type="button"
                    className="phrase-word"
                    aria-pressed={k === from}
                    disabled={k === 0}
                    onClick={() => toggleWord(k)}
                  >
                    {w}
                  </button>
                );
              })}
            </div>
            {tStarts ? (
              <div className="phrase-tr" dir="auto">
                {tWords.slice(tStarts[i], tStarts[i + 1]).map((w, j) => {
                  const k = tStarts[i]! + j;
                  return (
                    <button
                      key={k}
                      type="button"
                      className="phrase-tr-word"
                      aria-pressed={k === tStarts[i]}
                      disabled={k === 0 || !canMoveTranslation}
                      onClick={() => moveTranslation(k)}
                    >
                      {w}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
