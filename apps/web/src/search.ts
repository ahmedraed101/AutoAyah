import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { VideoConfig } from "@autoayah/core";
import { useCatalog, type Catalog } from "./catalog";
import { plainArabic, videoCaption } from "./caption";
import { surahTitle, useSurahs, type Surah } from "./surahs";

/** Everything a person might type to find a video: its caption and the surah name in both languages. */
export function videoSearchText(config: VideoConfig, surahs: Surah[], catalog: Catalog, lang: string): string {
  const caption = videoCaption(config, surahs, catalog, lang);
  const english = surahs.find((s) => s.number === config.surah)?.englishName ?? "";
  return plainArabic(`${caption.title} ${surahTitle(surahs, config.surah, "ar")} ${english}`).toLowerCase();
}

/** Folds spelling people rarely type exactly: tashkeel, tatweel, hamza seats, ta marbuta, alif maqsura and Arabic digits. */
export const foldText = (s: string) =>
  plainArabic(s)
    .replace(/ـ/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .toLowerCase();

/** Every word of the query has to appear. Tashkeel and letter case are ignored on both sides. */
export function matchesQuery(query: string, text: string): boolean {
  return plainArabic(query)
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}

/** Search text per id for a list of videos. `items` should be a stable reference; the text is built only while a query is typed. */
export function useSearchTexts<T extends { id: string; config: VideoConfig }>(query: string, items: T[]): Map<string, string> | null {
  const { i18n } = useTranslation();
  const surahs = useSurahs();
  const catalog = useCatalog();
  return useMemo(
    () => (query.trim() ? new Map(items.map((item) => [item.id, videoSearchText(item.config, surahs, catalog, i18n.language)])) : null),
    [query, items, surahs, catalog, i18n.language],
  );
}
