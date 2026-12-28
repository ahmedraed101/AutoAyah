import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import type { MediaTrim } from "@autoayah/core";
import { api, type MediaResult } from "../api";
import { browserStore } from "../browserStore";
import { clockText, trimText } from "../backgroundList";
import { loadSaved, markUsed, savedId, setFavourite, type SavedView } from "../savedMedia";
import { useEditor } from "../store";
import { localDigits } from "../surahs";
import { showToast } from "./Feedback";
import { Icon } from "./Icon";
import { MediaPreview } from "./MediaPreview";

export { mediaRefFrom } from "../backgroundList";

const keyOf = (m: { type: string; provider: string; id: string }) => `${m.type}-${m.provider}-${m.id}`;

/** Tell Unsplash it was used, keep a local copy so renders don't depend on the provider staying up, and note it in recent. */
export function rememberMedia(m: MediaResult, storageMode?: string) {
  void markUsed(m, storageMode).catch(() => undefined);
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

type Kind = "image" | "video";
type SavedState = Record<Kind, SavedView>;

const noSaved: SavedView = { favourites: [], recent: [] };

/** The lists after an item is marked or unmarked; the last-used order stays as it is. */
const withFavourite = (s: SavedView, m: MediaResult, on: boolean): SavedView => {
  const id = savedId(m);
  const others = s.favourites.filter((f) => savedId(f) !== id);
  return {
    favourites: on ? [{ ...m, favourite: true }, ...others] : others,
    recent: s.recent.map((r) => (savedId(r) === id ? { ...r, favourite: on } : r)),
  };
};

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
  const [saved, setSaved] = useState<SavedState>({ image: noSaved, video: noSaved });
  /** The lists as last loaded or changed, readable without waiting for a render. */
  const latestSaved = useRef<SavedState>(saved);
  /** Whether the lists were loaded at least once; until then a favourite is not toggled blind. */
  const savedLoaded = useRef(false);
  const [savedFailed, setSavedFailed] = useState(false);
  const [filter, setFilter] = useState<"all" | "favourites">("all");
  const [uploading, setUploading] = useState<{ done: number; total: number }>();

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

  /** Sets the lists on screen and in `latestSaved` together. */
  const commitSaved = (next: SavedState) => {
    latestSaved.current = next;
    setSaved(next);
  };

  /** Returns whether the lists loaded; without them the library still works, but favourites and recent picks do not show. */
  const loadSavedLists = async (): Promise<boolean> => {
    try {
      const [image, video] = await Promise.all([loadSaved("image", appConfig?.storageMode), loadSaved("video", appConfig?.storageMode)]);
      commitSaved({ image, video });
      savedLoaded.current = true;
      setSavedFailed(false);
      return true;
    } catch {
      setSavedFailed(true);
      return false;
    }
  };

  useEffect(() => {
    if (active) void loadSavedLists();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, mediaKind]);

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

  /** Uploads one after another, passing each to `onAdded` as it finishes. A failed file is skipped; the last error is returned. */
  const uploadAll = async (files: File[], onAdded: (m: MediaResult) => void): Promise<Error | undefined> => {
    let failure: Error | undefined;
    try {
      for (const [i, file] of files.entries()) {
        setUploading({ done: i, total: files.length });
        try {
          onAdded(await upload(file));
        } catch (err) {
          failure = err as Error;
        }
      }
    } finally {
      setUploading(undefined);
    }
    return failure;
  };

  const isFavourite = (m: MediaResult) => saved[m.type].favourites.some((f) => savedId(f) === savedId(m));

  /** Updates the screen at once; a failed save loads the lists as they are stored. If the lists never loaded, they load first, so an unknown favourite is never overwritten. */
  const toggleFavourite = async (m: MediaResult) => {
    const wasLoaded = savedLoaded.current;
    if (!wasLoaded && !(await loadSavedLists())) {
      showToast(t("savedFailed"), { error: true });
      return;
    }
    const current = latestSaved.current[m.type];
    const already = current.favourites.some((f) => savedId(f) === savedId(m));
    // Loaded just now and already a favourite: the heart now shows it, so the press stops here.
    if (!wasLoaded && already) return;
    const on = !already;
    commitSaved({ ...latestSaved.current, [m.type]: withFavourite(current, m, on) });
    setFavourite(m, on, appConfig?.storageMode).catch((err: Error) => {
      void loadSavedLists();
      showToast(err.message, { error: true });
    });
  };

  /** A favourite remembers the part last chosen for it. */
  const rememberPart = (m: MediaResult) => {
    if (!isFavourite(m)) return;
    const id = savedId(m);
    const view = latestSaved.current[m.type];
    const update = (list: SavedView["recent"]) => list.map((f) => (savedId(f) === id ? { ...f, trim: m.trim } : f));
    commitSaved({ ...latestSaved.current, [m.type]: { favourites: update(view.favourites), recent: update(view.recent) } });
    setFavourite(m, true, appConfig?.storageMode).catch((err: Error) => {
      void loadSavedLists();
      showToast(err.message, { error: true });
    });
  };

  return {
    media,
    mediaKind,
    setMediaKind,
    mediaNote,
    mediaDone,
    searching,
    query,
    search,
    loadMore,
    uploading,
    uploadAll,
    filter,
    setFilter,
    favourites: saved[mediaKind].favourites,
    recent: saved[mediaKind].recent,
    isFavourite,
    toggleFavourite,
    rememberPart,
    savedFailed,
    refreshSaved: loadSavedLists,
  };
}

export type BackgroundLibrary = ReturnType<typeof useBackgroundLibrary>;

/** The clock of a video's length, or of its used part ("0:03–0:13"), shown on its tile. */
const lengthText = (m: MediaResult, lang: string) => {
  if (m.type !== "video" || !m.duration) return undefined;
  if (!m.trim) return clockText(m.duration, lang);
  return trimText(m.trim, lang);
};

/** A tile starts playing its video after the pointer rests on it this long. */
const HOVER_DELAY_MS = 300;

function MediaTile({
  m,
  index,
  on,
  order,
  favourite,
  hovering,
  onHover,
  onPick,
  onPreview,
  onFavourite,
}: {
  m: MediaResult;
  index: number;
  on: boolean;
  order?: string;
  favourite?: boolean;
  hovering: boolean;
  onHover: (key: string | undefined) => void;
  onPick: () => void;
  onPreview: () => void;
  onFavourite?: () => void;
}) {
  const { t } = useTranslation();
  const { lang } = useEditor();
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const length = lengthText(m, lang);

  const enter = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || m.type !== "video" || !m.url) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    window.clearTimeout(timer.current);
    const key = keyOf(m);
    timer.current = window.setTimeout(() => onHover(key), HOVER_DELAY_MS);
  };
  const leave = () => {
    window.clearTimeout(timer.current);
    onHover(undefined);
  };

  return (
    <div className={`media-tile${on ? " on" : ""}${m.checked === false ? " unchecked" : ""}`} onPointerEnter={enter} onPointerLeave={leave}>
      <button type="button" className="media-tile-select" title={m.attribution} aria-pressed={on} onClick={onPick}>
        {m.previewUrl !== undefined || m.type !== "video" ? (
          <img src={m.previewUrl ?? m.url} alt={m.attribution ?? ""} loading="lazy" />
        ) : (
          <video src={m.url} preload="metadata" muted playsInline />
        )}
        {hovering && m.type === "video" && m.url ? <video className="media-tile-hover" src={m.url} muted loop autoPlay playsInline /> : null}
        {order !== undefined ? (
          <span className="tick tick-num">{order}</span>
        ) : on ? (
          <span className="tick">
            <Icon name="check" size={14} />
          </span>
        ) : null}
      </button>
      {onFavourite ? (
        <button
          type="button"
          className="media-fav-btn"
          aria-pressed={!!favourite}
          aria-label={`${favourite ? t("unfavourite") : t("favourite")}: ${m.attribution ?? localDigits(index + 1, lang)}`}
          title={favourite ? t("unfavourite") : t("favourite")}
          onClick={onFavourite}
        >
          <Icon name="heart" size={16} />
        </button>
      ) : null}
      <button
        type="button"
        className="media-preview-btn"
        aria-label={`${t("previewMedia")}: ${m.attribution ?? localDigits(index + 1, lang)}`}
        title={t("previewMedia")}
        onClick={onPreview}
      >
        <Icon name={m.type === "video" ? "play" : "expand"} size={14} />
      </button>
      {length ? (
        <span className="media-tile-len" dir="ltr">
          {length}
        </span>
      ) : null}
    </div>
  );
}

export type MediaGridProps = {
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
  /** The part in use of an item that is already picked, and how to change it. */
  partOf?: (m: MediaResult) => MediaTrim | undefined;
  onPart?: (m: MediaResult) => void;
  isFavourite?: (m: MediaResult) => boolean;
  onFavourite?: (m: MediaResult) => void;
};

export function MediaGrid({
  items,
  isSelected,
  onPick,
  orderOf,
  actionLabel,
  actionDisabled,
  onAddAgain,
  partOf,
  onPart,
  isFavourite,
  onFavourite,
}: MediaGridProps) {
  const { t } = useTranslation();
  const [previewing, setPreviewing] = useState<MediaResult>();
  const [hoverKey, setHoverKey] = useState<string>();
  const label = actionLabel ?? ((_m: MediaResult, selected: boolean) => (selected ? t("selectedBackground") : t("useBackground")));

  return (
    <div className="media-grid">
      {items.map((m, i) => (
        <MediaTile
          key={keyOf(m)}
          m={m}
          index={i}
          on={isSelected(m)}
          order={orderOf?.(m)}
          favourite={isFavourite?.(m)}
          hovering={hoverKey === keyOf(m)}
          onHover={setHoverKey}
          onPick={() => {
            if (!actionDisabled?.(m, isSelected(m))) onPick(m);
          }}
          onPreview={() => setPreviewing(partOf && isSelected(m) ? { ...m, trim: partOf(m) } : m)}
          onFavourite={onFavourite && isFavourite ? () => onFavourite(m) : undefined}
        />
      ))}
      {previewing ? (
        <MediaPreview
          item={previewing}
          action={label(previewing, isSelected(previewing))}
          disabled={actionDisabled?.(previewing, isSelected(previewing)) ?? false}
          onPick={(m) => onPick(m)}
          onPart={onPart && isSelected(previewing) ? onPart : undefined}
          onAddAgain={onAddAgain && isSelected(previewing) ? (m) => onAddAgain(m) : undefined}
          favourite={isFavourite ? isFavourite(previewing) : undefined}
          onFavourite={onFavourite ? (m) => onFavourite(m) : undefined}
          onClose={() => setPreviewing(undefined)}
        />
      ) : null}
    </div>
  );
}

/** Shows only the favourites of the current kind while pressed. */
export function FavouritesButton({ library }: { library: BackgroundLibrary }) {
  const { t } = useTranslation();
  const { lang } = useEditor();
  const { favourites, filter, setFilter, query } = library;
  if (query) return null;
  const on = filter === "favourites";
  return (
    <button
      type="button"
      className="btn btn-quiet fav-filter"
      aria-pressed={on}
      aria-label={`${t("favourites")} (${localDigits(favourites.length, lang)})`}
      title={t("favourites")}
      onClick={() => setFilter(on ? "all" : "favourites")}
    >
      <Icon name="heart" size={18} />
      {localDigits(favourites.length, lang)}
    </button>
  );
}

/** The progress of an upload in progress: "Uploading 2 of 5…". Nothing when no upload runs. */
export function UploadHint({ uploading }: { uploading: BackgroundLibrary["uploading"] }) {
  const { t } = useTranslation();
  const { lang } = useEditor();
  if (!uploading) return null;
  return (
    <p className="field-hint" role="status">
      {uploading.total === 1
        ? t("uploadingOne")
        : t("uploadingMany", { n: localDigits(uploading.done + 1, lang), total: localDigits(uploading.total, lang) })}
    </p>
  );
}

/** The browse list: All (recent picks, then the library) or Favourites, or only the results of a stock search. */
export function MediaSections({ library, ...grid }: { library: BackgroundLibrary } & Omit<MediaGridProps, "items">) {
  const { t } = useTranslation();
  const { lang } = useEditor();
  const { media, query, favourites, recent, filter, setFilter, mediaDone, searching, loadMore, mediaKind, savedFailed, refreshSaved } = library;
  const searchOn = query !== "";
  const recentShown = searchOn || filter === "favourites" ? [] : recent.slice(0, 6);
  const shownIds = new Set(recentShown.map(keyOf));
  const rest = media.filter((m) => !shownIds.has(keyOf(m)));

  const footer = mediaDone ? (
    <p className="field-hint">{t("mediaExhausted")}</p>
  ) : (
    <button type="button" className="btn btn-quiet load-more" disabled={searching} onClick={() => void loadMore(mediaKind)}>
      {searching ? t("searching") : t("loadMore")}
    </button>
  );

  if (searchOn) {
    return (
      <>
        {searching && !media.length ? (
          <p className="field-hint" role="status">
            {t("searching")}
          </p>
        ) : null}
        {media.length ? <MediaGrid items={media} {...grid} /> : null}
        {media.length ? footer : null}
      </>
    );
  }

  return (
    <>
      {savedFailed ? (
        <div className="notice warn" role="alert">
          {t("savedFailed")}{" "}
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => void refreshSaved()}>
            {t("retry")}
          </button>
        </div>
      ) : null}
      {filter === "favourites" ? (
        <>
          <MediaGrid items={favourites} {...grid} />
          {favourites.length || savedFailed ? null : <p className="field-hint">{t("favouritesEmpty")}</p>}
        </>
      ) : (
        <>
          {recentShown.length ? (
            <>
              <p className="media-subhead">{t("lastUsed")}</p>
              <MediaGrid items={recentShown} {...grid} />
              {rest.length ? <p className="media-subhead">{t("allMedia")}</p> : null}
            </>
          ) : null}
          {rest.length ? <MediaGrid items={rest} {...grid} /> : null}
          {footer}
        </>
      )}
    </>
  );
}
