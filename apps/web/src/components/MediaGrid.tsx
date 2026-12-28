import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type MediaResult } from "../api";
import { browserStore } from "../browserStore";
import { useEditor } from "../store";
import { localDigits } from "../surahs";
import { Icon } from "./Icon";
import { MediaPreview } from "./MediaPreview";

export { mediaRefFrom } from "../backgroundList";

const keyOf = (m: { type: string; provider: string; id: string }) => `${m.type}-${m.provider}-${m.id}`;

/** Tell Unsplash it was used, and keep a local copy so renders don't depend on the provider staying up. */
export function rememberMedia(m: MediaResult, storageMode?: string) {
  if (m.provider === "unsplash" && m.downloadLocation) {
    const keys = storageMode === "browser" ? browserStore.getKeys() : Promise.resolve(undefined);
    void keys.then((k) => api.trackUnsplash(m.downloadLocation!, k?.unsplash).catch(() => undefined));
  }
  if (m.provider === "pexels" || m.provider === "unsplash" || m.provider === "pixabay") {
    api.keepMedia({ type: m.type, media: m }).catch(() => undefined);
  }
}

/** The length of an uploaded video, read in the browser; undefined when it cannot be read in time. */
function videoDuration(src: string) {
  return new Promise<number | undefined>((resolve) => {
    const video = document.createElement("video");
    const finish = (seconds?: number) => {
      clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(seconds);
    };
    const timer = setTimeout(() => finish(undefined), 8000);
    video.preload = "metadata";
    video.onloadedmetadata = () => finish(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined);
    video.onerror = () => finish(undefined);
    video.src = src;
  });
}

/** People-filtered library shown in the editor and when a series picks its backgrounds. Stock search replaces it while active. */
export function useBackgroundLibrary(active: boolean) {
  const { t } = useTranslation();
  const { appConfig } = useEditor();
  const [media, setMedia] = useState<MediaResult[]>([]);
  const [mediaKind, setMediaKind] = useState<"image" | "video">("image");
  const [mediaNote, setMediaNote] = useState<string>();
  const [mediaDone, setMediaDone] = useState(false);
  const [searching, setSearching] = useState(false);
  /** The stock search on screen; empty means the library. */
  const [query, setQuery] = useState("");
  const [reload, setReload] = useState(0);
  const shownKind = useRef(mediaKind);
  /** Identifies the list on screen, so a response for an earlier kind, query or list is dropped. */
  const listKey = useRef("");
  const searchPage = useRef(1);
  const searchPortrait = useRef(false);

  const browserKeys = async () => (appConfig?.storageMode === "browser" ? await browserStore.getKeys() : undefined);

  const addNew = (prev: MediaResult[], added: MediaResult[]) => {
    const seen = new Set(prev.map(keyOf));
    return [...prev, ...added.filter((m) => !seen.has(keyOf(m)))];
  };

  const runSearch = async (kind: "image" | "video", q: string, portrait: boolean, page: number) => {
    const key = `search\n${kind}\n${q}`;
    listKey.current = key;
    setSearching(true);
    try {
      const res = await api.searchMedia({ query: q, kind, page, portrait, keys: await browserKeys() });
      if (listKey.current !== key) return;
      searchPage.current = res.page;
      setMedia((prev) => (page === 1 ? res.results : addNew(prev, res.results)));
      setMediaDone(!res.hasMore);
      setMediaNote(res.unchecked ? t("uncheckedResults", { n: res.unchecked }) : undefined);
    } catch (err) {
      if (listKey.current === key) setMediaNote((err as Error).message);
    } finally {
      if (listKey.current === key) setSearching(false);
    }
  };

  const loadMore = async (kind: "image" | "video" = mediaKind) => {
    if (query) {
      await runSearch(kind, query, searchPortrait.current, searchPage.current + 1);
      return;
    }
    const key = `library\n${kind}`;
    listKey.current = key;
    setSearching(true);
    try {
      const res = await api.moreMedia({ kind, keys: await browserKeys() });
      if (listKey.current !== key) return;
      setMedia((prev) => addNew(prev, res.added));
      setMediaDone(res.exhausted);
      const notes = [
        res.unchecked ? t("uncheckedResults", { n: res.unchecked }) : "",
        res.limited.length ? t("providersLimited", { names: res.limited.join(", ") }) : "",
      ].filter(Boolean);
      setMediaNote(notes.join(" ") || undefined);
    } catch (err) {
      if (listKey.current === key) setMediaNote((err as Error).message);
    } finally {
      if (listKey.current === key) setSearching(false);
    }
  };

  /** An empty text returns to the library. */
  const search = async (text: string, portrait: boolean) => {
    const q = text.trim();
    searchPortrait.current = portrait;
    setQuery(q);
    setMedia([]);
    setMediaNote(undefined);
    if (!q) {
      setReload((n) => n + 1);
      return;
    }
    await runSearch(mediaKind, q, portrait, 1);
  };

  useEffect(() => {
    if (!active) return;
    if (shownKind.current !== mediaKind) setMedia([]);
    shownKind.current = mediaKind;
    setMediaNote(undefined);
    setMediaDone(false);
    if (query) {
      void runSearch(mediaKind, query, searchPortrait.current, 1);
      return;
    }
    const key = `library\n${mediaKind}`;
    listKey.current = key;
    // The request this replaces no longer owns the flag.
    setSearching(false);
    let live = true;
    api
      .mediaLibrary(mediaKind)
      .then((res) => {
        if (!live || listKey.current !== key) return;
        setMedia((prev) => {
          const saved = new Set(res.results.map(keyOf));
          return [...res.results, ...prev.filter((m) => !saved.has(keyOf(m)))];
        });
        if (!res.results.length) void loadMore(mediaKind);
      })
      .catch((err: Error) => live && listKey.current === key && setMediaNote(err.message));
    return () => {
      live = false;
    };
    // loadMore closes over the latest keys; re-running it on every render would refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, mediaKind, reload]);

  const upload = async (file: File) => {
    const item = await api.uploadMedia(file);
    const duration = item.type === "video" && !item.duration && item.url ? await videoDuration(item.url) : undefined;
    const added = duration ? { ...item, duration } : item;
    setMedia((prev) => [added, ...prev.filter((m) => keyOf(m) !== keyOf(item))]);
    return added;
  };

  return { media, mediaKind, setMediaKind, mediaNote, mediaDone, searching, query, search, loadMore, upload };
}

export function MediaGrid({
  items,
  isSelected,
  onPick,
  orderOf,
  actionLabel,
  actionDisabled,
  onAddAgain,
}: {
  items: MediaResult[];
  isSelected: (m: MediaResult) => boolean;
  onPick: (m: MediaResult) => void;
  /** The 1-based positions of an item in a list of backgrounds, shown instead of the tick. */
  orderOf?: (m: MediaResult) => string | undefined;
  /** The label of the preview's primary button. */
  actionLabel?: (m: MediaResult, selected: boolean) => string;
  actionDisabled?: (m: MediaResult, selected: boolean) => boolean;
  /** Offered in the preview of an item that is already in use. */
  onAddAgain?: (m: MediaResult) => void;
}) {
  const { t } = useTranslation();
  const { lang } = useEditor();
  const [previewing, setPreviewing] = useState<MediaResult>();
  const label = actionLabel ?? ((_m: MediaResult, selected: boolean) => (selected ? t("selectedBackground") : t("useBackground")));

  return (
    <div className="media-grid">
      {items.map((m, i) => {
        const on = isSelected(m);
        const order = orderOf?.(m);
        return (
          <div key={keyOf(m)} className={`media-tile${on ? " on" : ""}${m.checked === false ? " unchecked" : ""}`}>
            <button
              type="button"
              className="media-tile-select"
              title={m.attribution}
              aria-pressed={on}
              onClick={() => onPick(m)}
            >
              {m.previewUrl !== undefined || m.type !== "video" ? (
                <img src={m.previewUrl ?? m.url} alt={m.attribution ?? ""} loading="lazy" />
              ) : (
                <video src={m.url} preload="metadata" muted playsInline />
              )}
              {order !== undefined ? (
                <span className="tick tick-num">{order}</span>
              ) : on ? (
                <span className="tick">
                  <Icon name="check" size={14} />
                </span>
              ) : null}
            </button>
            <button
              type="button"
              className="media-preview-btn"
              aria-label={`${t("previewMedia")}: ${m.attribution ?? localDigits(i + 1, lang)}`}
              title={t("previewMedia")}
              onClick={() => setPreviewing(m)}
            >
              <Icon name={m.type === "video" ? "play" : "expand"} size={14} />
            </button>
          </div>
        );
      })}
      {previewing ? (
        <MediaPreview
          item={previewing}
          action={label(previewing, isSelected(previewing))}
          disabled={actionDisabled?.(previewing, isSelected(previewing)) ?? false}
          onPick={() => onPick(previewing)}
          onAddAgain={onAddAgain && isSelected(previewing) ? () => onAddAgain(previewing) : undefined}
          onClose={() => setPreviewing(undefined)}
        />
      ) : null}
    </div>
  );
}
