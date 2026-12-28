import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Player, type PlayerRef } from "@remotion/player";
import { useTranslation } from "react-i18next";
import {
  ASPECT_RATIOS,
  AMBIENCE_PRESETS,
  ayahKey,
  buildTimeline,
  canUseMode,
  DEFAULT_PHRASE_DIM,
  DEFAULT_PHRASE_WORDS,
  hashConfig,
  holdOverride,
  isMushafMode,
  needsWordTimings,
  projectName,
  spansSurahs,
  withWordHighlight,
  withoutWordHighlight,
  type BackgroundSegment,
  type PhraseOverride,
  type VideoConfig,
  type VideoMode,
} from "@autoayah/core";
import { Link } from "react-router-dom";
import { AutoAyahComposition, backgroundSpans, restFrame, settledFrame } from "@autoayah/templates";
import { api, type MediaResult, type PreviewResult } from "../api";
import { downloadHref, downloadName, useCaption } from "../caption";
import { CaptionCopy } from "../components/Caption";
import { thumbUrl } from "../components/VideoThumb";
import { showToast } from "../components/Feedback";
import { NameDialog } from "../components/NameDialog";
import { PresetsPanel } from "../components/PresetsPanel";
import { PublishToYouTube } from "../components/PublishToYouTube";
import { Field, Group, Section, Segmented, Select, Slider, Stepper, Switch } from "../components/controls";
import { SearchSelect } from "../components/SearchSelect";
import { Icon, Rosette } from "../components/Icon";
import { isActive, useJobs } from "../jobs";
import { EditorStoreContext, editorStore, hasUnsavedWork, isDirty, takeSnapshot, useEditor, type OpenProject, type Panel } from "../store";
import { defaultPreset, savedItems } from "../savedItems";
import { undoTo } from "../undo";
import { RangePicker } from "../components/RangePicker";
import { PhraseEditor } from "../components/PhraseEditor";
import { FavouritesButton, MediaSections, UploadHint, rememberMedia, useBackgroundLibrary } from "../components/MediaGrid";
import { BackgroundTimeline } from "../components/BackgroundTimeline";
import { MediaPreview } from "../components/MediaPreview";
import { useDragSort } from "../dragSort";
import {
  addBackgrounds,
  trimText,
  appendBackground,
  duplicateBackground,
  isInList,
  isCutShort,
  isMediaBackground,
  moveBackground,
  pickBackground,
  playTimes,
  positionsOf,
  insertBackground,
  removeBackground,
  rowKeys,
  sameMedia,
  sameTrim,
  segmentIdentity,
  setPlay,
  setSeveral,
  setTrim,
} from "../backgroundList";
import { BackgroundPlay, PlayTimes } from "../components/BackgroundPlay";
import { useDivisionTitle } from "../components/SurahLabel";
import { localDigits, projectLabel, rangeText, surahTitle, useSurahs } from "../surahs";
import { languageName } from "../catalog";

type Option = { id: string; name: string; nameAr?: string; language?: string; hasWordTimings?: boolean };

const TABS: Panel[] = ["ayat", "recitation", "look", "background", "presets"];
const VIEWS: VideoMode[] = ["mushafPage", "ayah", "phrases"];
const EXPORTS: { value: VideoConfig["export"]; label: string }[] = [
  { value: "mp4", label: "MP4" },
  { value: "webm", label: "WebM" },
  { value: "png", label: "PNG" },
  { value: "srt", label: "SRT" },
  { value: "batch", label: "ZIP" },
];
const PAPERS: VideoConfig["style"]["mushafPaper"][] = ["auto", "ivory", "white", "sepia", "mint", "night"];
const FRAMES: VideoConfig["style"]["mushafFrame"][] = ["classic", "ornate", "simple", "card", "none"];
const TRANSITIONS: VideoConfig["style"]["transition"][] = ["fade", "slide", "rise", "zoom", "blur", "none"];
const MAX_PREVIEW_HEIGHT = 720;
const percent = (v: number) => `${Math.round(v * 100)}%`;
const clock = (sec: number) => {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Fields that can move a slide in time; a timeline with the recitation stays exact while only backgrounds and sound levels change. */
const timingKey = (c: VideoConfig) =>
  JSON.stringify({
    ...c,
    export: undefined,
    png: c.mode === "phrases" && c.export === "png",
    pngFrame: undefined,
    pngAyah: undefined,
    backgrounds: undefined,
    backgroundChange: undefined,
    audio: undefined,
  });

/** The composed video with the backgrounds and sound levels as they are now, on the copies of the files the server already saved. */
function withLiveBackgrounds(result: PreviewResult, config: VideoConfig): PreviewResult {
  const saved = result.config.backgrounds;
  const backgrounds = config.backgrounds.map((b) => {
    const url = saved.find((s) => sameMedia(segmentIdentity(s), segmentIdentity(b)))?.media?.url;
    return b.media && url ? { ...b, media: { ...b.media, url } } : b;
  });
  const slides =
    backgrounds.length > 1 ? result.timeline.slides : result.timeline.slides.map((s) => (s.backgroundIndex ? { ...s, backgroundIndex: 0 } : s));
  return {
    ...result,
    timeline: { ...result.timeline, slides },
    config: { ...result.config, backgrounds, backgroundChange: config.backgroundChange, audio: config.audio },
  };
}

/** Fields the server needs for the text-only view; timing, style and backgrounds are applied in the browser. */
const draftKey = (c: VideoConfig) =>
  JSON.stringify([
    c.surah,
    c.from,
    c.toSurah,
    c.to,
    c.mode,
    c.tafsir,
    c.translation,
    c.aspectRatio,
    c.style.tajweed,
    c.style.mushafHd,
    c.style.mushafView,
  ]);

export function Editor({ variant = "editor" }: { variant?: "editor" | "template" }) {
  const template = variant === "template";
  const { t } = useTranslation();
  const {
    config,
    configError,
    missing,
    setConfig,
    setNested,
    updateConfig,
    panel,
    setPanel,
    appConfig,
    selectedAyah,
    setSelectedAyah,
    setProject,
    project,
    start,
    lang,
    newVideo,
    restore,
    videoKey,
  } = useEditor();

  const surahs = useSurahs();
  const divisionTitle = useDivisionTitle();
  const [reciters, setReciters] = useState<Option[]>([]);
  const [tafsirs, setTafsirs] = useState<Option[]>([]);
  const reciterTimed = !missing.reciter && reciters.find((r) => r.id === config.reciter)?.hasWordTimings === true;
  const [translations, setTranslations] = useState<Option[]>([]);
  const [draft, setDraft] = useState<PreviewResult>();
  const [composed, setComposed] = useState<{ timing: string; result: PreviewResult }>();
  const [composing, setComposing] = useState(false);
  const [error, setError] = useState<string>();
  const [draftError, setDraftError] = useState<string>();
  const { jobs, upsert } = useJobs();
  const [dismissedResult, setDismissedResult] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [naming, setNaming] = useState(false);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const library = useBackgroundLibrary(panel === "background");
  const videoStore = useContext(EditorStoreContext) ?? editorStore;
  const [mediaQuery, setMediaQuery] = useState("");
  /** `row` is set when the preview was opened from a list row: its remove and add-again act on that row. */
  /** The row the timing strip pointed at, lit for a moment. */
  const [flashRow, setFlashRow] = useState<number>();
  const [previewBg, setPreviewBg] = useState<{ item: MediaResult; row: number }>();
  /** Undefined until the user picks a view: then edit when there is a media background, else browse. */
  const [bgView, setBgView] = useState<"browse" | "edit">();
  const mediaCount = config.backgrounds.filter(isMediaBackground).length;
  const shownBgView = bgView ?? (mediaCount ? "edit" : "browse");
  /** Any change made while the view is still automatic fixes it to the view on screen. */
  const bgUpdate = (fn: (c: VideoConfig) => Partial<VideoConfig>) => {
    setBgView((v) => v ?? shownBgView);
    return updateConfig(fn);
  };
  const bgHead = useRef<HTMLDivElement>(null);
  const bgSwitch = useRef<HTMLDivElement>(null);
  const browseRef = useRef<HTMLDivElement>(null);
  const editRef = useRef<HTMLDivElement>(null);
  /** Each view's scroll position, kept while the other view is shown; a view seen before is not re-aligned. */
  const bgTop = useRef({ browse: 0, edit: 0 });
  const bgSeen = useRef({ browse: false, edit: false });
  /** Brings a view's start to just under the sticky switch. */
  const bgViewStart = (view: "browse" | "edit") => {
    const el = body.current;
    const node = view === "browse" ? browseRef.current : editRef.current;
    if (!el || !node) return;
    const delta = node.getBoundingClientRect().top - el.getBoundingClientRect().top;
    el.scrollTo({ top: Math.max(0, el.scrollTop + delta - (bgHead.current?.offsetHeight ?? 0)) });
  };
  const switchBgView = (view: "browse" | "edit") => {
    if (view === shownBgView) {
      bgViewStart(view);
      return;
    }
    if (body.current) bgTop.current[shownBgView] = body.current.scrollTop;
    if (view === "browse") void library.refreshSaved();
    setBgView(view);
  };
  const bgFields = useRef<HTMLDivElement>(null);
  const bgList = useRef<HTMLOListElement>(null);
  const sort = useDragSort(bgList, (from, to) => bgUpdate((c) => moveBackground(c, from, to - from)), bgHead);
  /** Where focus goes after a list edit: a row's arrow or remove button, or the Several option when the list empties. */
  const pendingFocus = useRef<{ index: number; act: "earlier" | "later" | "remove" | "duplicate" } | "browse" | undefined>(undefined);
  /** Set by a phrase edit: the word whose phrase to show once the recomputed timeline is in. */
  const pendingSeek = useRef<{ key: string; word: number } | undefined>(undefined);
  const composeAbort = useRef<AbortController | null>(null);
  /** Set when the user asked to play; returning to a composed video by editing must not start it. */
  const playWhenComposed = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const activeTab = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const player = useRef<PlayerRef>(null);
  const [playingAyah, setPlayingAyah] = useState<string>();
  const [stageSize, setStageSize] = useState({ width: 400, height: 700 });
  const [fullscreenPreview, setFullscreenPreview] = useState(false);

  // A new or opened video starts with the view chosen automatically again.
  useEffect(() => {
    setBgView(undefined);
    bgSeen.current = { browse: false, edit: false };
  }, [project?.id, start]);

  // A view's first visit starts under the sticky switch when the switch is stuck; later visits return to where they were.
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || panel !== "background") return;
    if (bgSeen.current[shownBgView]) {
      el.scrollTop = bgTop.current[shownBgView];
      return;
    }
    bgSeen.current[shownBgView] = true;
    const head = bgHead.current;
    const stuck = !!head && head.getBoundingClientRect().top - el.getBoundingClientRect().top <= 1 && el.scrollTop > 0;
    if (stuck) bgViewStart(shownBgView);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownBgView, panel]);

  // Runs after every render, so the focus lands once the list has been re-drawn.
  useEffect(() => {
    const want = pendingFocus.current;
    if (!want) return;
    pendingFocus.current = undefined;
    if (want === "browse") {
      bgSwitch.current?.querySelector<HTMLButtonElement>("button")?.focus();
      return;
    }
    const row = bgList.current?.children[want.index];
    let target = row?.querySelector<HTMLButtonElement>(`button[data-act="${want.act}"]`);
    if (target?.disabled) target = row?.querySelector<HTMLButtonElement>(`button[data-act="${want.act === "earlier" ? "later" : "earlier"}"]`);
    target?.scrollIntoView({ block: "nearest" });
    target?.focus({ preventScroll: true });
  });

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!fullscreenPreview) return;
    const sync = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreenPreview(false);
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sync();
    window.addEventListener("resize", sync);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("resize", sync);
      window.removeEventListener("keydown", onKey);
    };
  }, [fullscreenPreview]);

  useEffect(() => {
    const fail = (e: Error) => setError(e.message);
    void api.reciters().then(setReciters).catch(fail);
    void api.tafsirs().then(setTafsirs).catch(fail);
    void api.translations().then(setTranslations).catch(fail);
  }, []);

  useEffect(() => {
    // Wait for the reciter catalog so a saved project's highlighting isn't dropped while it loads.
    if (reciters.length && !reciterTimed && needsWordTimings(config.mode)) setConfig({ mode: withoutWordHighlight(config.mode) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reciters.length, reciterTimed, config.mode]);

  const textKey = missing.surah ? "" : draftKey(config);
  useEffect(() => {
    setPlayingAyah(undefined);
    if (!textKey) {
      setDraft(undefined);
      return;
    }
    const ac = new AbortController();
    const timer = setTimeout(() => {
      api
        .draft(config, ac.signal)
        .then((d) => {
          setDraft(d);
          setDraftError(undefined);
        })
        .catch((e: Error) => {
          if (e.name === "AbortError") return;
          setDraft(undefined);
          setDraftError(e.message);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textKey]);

  // Any edit that moves the text or the recitation goes back to the live view, and cancels a compose in flight.
  const exactKey = timingKey(config);
  const isComposed = composed?.timing === exactKey && !missing.reciter;
  useEffect(() => {
    composeAbort.current?.abort();
    playWhenComposed.current = false;
  }, [exactKey]);

  const liveTimeline = useMemo(() => {
    if (!draft) return undefined;
    const ayat = draft.timeline.slides.map((s) => s.ayah);
    return buildTimeline(config, { ...draft, surah: draft.config.surah, ayat, draft: true });
  }, [draft, config]);

  const composedView = useMemo(
    () => (isComposed && composed ? withLiveBackgrounds(composed.result, config) : undefined),
    [isComposed, composed, config],
  );
  const shown: PreviewResult | undefined = composedView
    ? composedView
    : draft && liveTimeline
      ? { ...draft, timeline: liveTimeline, config, warnings: [...new Set([...draft.warnings, ...liveTimeline.warnings])] }
      : undefined;

  // Composed: go to the selected ayah, and play if that was asked for. Back to live (any edit): stop, so nothing plays without controls.
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    if (!isComposed) {
      p.pause();
      return;
    }
    const from = composed!.result.timeline.slides.find((s) => ayahKey(s.ayah.surah ?? config.surah, s.ayah.number) === selectedAyah);
    p.seekTo(from ? restFrame(from) : 0);
    if (playWhenComposed.current) p.play();
    playWhenComposed.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isComposed]);

  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
    const tab = activeTab.current?.getBoundingClientRect();
    const bar = activeTab.current?.parentElement;
    if (!tab || !bar) return;
    // Scrolls the tab bar only; scrollIntoView would also move the page.
    const edges = bar.getBoundingClientRect();
    if (tab.left < edges.left) bar.scrollLeft += tab.left - edges.left;
    else if (tab.right > edges.right) bar.scrollLeft += tab.right - edges.right;
  }, [panel]);

  const slides = shown?.timeline.slides;
  useEffect(() => {
    const p = player.current;
    if (!p || !slides?.length) return;
    const onFrame = (e: { detail: { frame: number } }) => {
      let s = slides[0];
      for (const x of slides) if (x.startFrame <= e.detail.frame) s = x;
      if (s) setPlayingAyah(ayahKey(slideRef(s).surah, s.ayah.number));
    };
    p.addEventListener("frameupdate", onFrame);
    return () => p.removeEventListener("frameupdate", onFrame);
  }, [slides]);

  useEffect(() => {
    if (playingAyah == null) return;
    strip.current
      ?.querySelector<HTMLElement>(".ayah-seg.playing")
      ?.scrollIntoView({ inline: "nearest", block: "nearest", behavior: "smooth" });
  }, [playingAyah]);

  const previewSpans = new Set(slides?.map((s) => s.ayah.surah)).size > 1;
  const totalSeconds = slides?.reduce((sum, s) => sum + s.durationInSeconds, 0) ?? 0;

  const name = projectName(config);
  const dirty = isDirty({ config, project });
  const multiSurah = spansSurahs(config);
  const division = divisionTitle(config);
  const slideRef = (s: { ayah: { surah?: number; number: number } }) => ({ surah: s.ayah.surah ?? config.surah, ayah: s.ayah.number });
  const selectedRef = selectedAyah?.split(":").map(Number) as [number, number] | undefined;
  const caps = appConfig?.capabilities ?? { wordTimings: false, mushafLayout: false, fullTafsirCatalog: false, translations: false };
  const ready = !missing.surah && !missing.reciter;
  const canCreate = !missing.surah && (config.export === "png" || !missing.reciter);

  const phraseSlide =
    slides?.find((s) => !s.ayah.basmalaIntro && ayahKey(slideRef(s).surah, s.ayah.number) === selectedAyah) ??
    slides?.find((s) => !s.ayah.basmalaIntro);
  const phraseKey = phraseSlide ? ayahKey(slideRef(phraseSlide).surah, phraseSlide.ayah.number) : undefined;
  const setPhrase = (next: PhraseOverride | null) => {
    if (!phraseKey) return;
    const phrases = { ...config.phrases };
    if (next) phrases[phraseKey] = next;
    else delete phrases[phraseKey];
    setConfig({ phrases: Object.keys(phrases).length ? phrases : undefined });
  };

  // After a phrase edit, show the phrase that holds the tapped word in the recomputed timeline.
  useEffect(() => {
    const target = pendingSeek.current;
    if (!target || !shown) return;
    pendingSeek.current = undefined;
    const slide = shown.timeline.slides.find((s) => ayahKey(slideRef(s).surah, s.ayah.number) === target.key);
    const span = slide?.phrases?.find((x) => target.word >= x.from && target.word < x.to);
    if (!slide || !span) return;
    player.current?.seekTo(slide.startFrame + Math.min(span.startFrame + 10, Math.max(span.startFrame, span.endFrame - 1)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.timeline]);

  const portraitFrame = config.aspectRatio === "9:16" || config.aspectRatio === "4:5";
  const aspect = ASPECT_RATIOS[config.aspectRatio];
  const playerStyle = useMemo(() => {
    const maxH = Math.max(160, Math.min(MAX_PREVIEW_HEIGHT, stageSize.height));
    const scale = Math.min(maxH / aspect.height, stageSize.width / aspect.width);
    return { width: Math.round(aspect.width * scale), height: Math.round(aspect.height * scale) };
  }, [aspect, stageSize]);
  const fullscreenStyle = useMemo(() => {
    const pad = 16;
    const chrome = 56;
    const maxW = Math.max(160, viewport.width - pad * 2);
    const maxH = Math.max(160, viewport.height - chrome - pad * 2);
    const scale = Math.min(maxW / aspect.width, maxH / aspect.height);
    return { width: Math.round(aspect.width * scale), height: Math.round(aspect.height * scale) };
  }, [aspect, viewport]);

  const compose = async (play = true) => {
    if (missing.reciter) {
      setPanel("recitation");
      return;
    }
    const ac = new AbortController();
    composeAbort.current = ac;
    setComposing(true);
    setError(undefined);
    try {
      const result = await api.preview(config, ac.signal);
      if (ac.signal.aborted) return;
      playWhenComposed.current = play;
      setComposed({ timing: exactKey, result });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      if (composeAbort.current === ac) setComposing(false);
    }
  };

  const generate = async () => {
    setError(undefined);
    upsert(await api.createJob(jobConfig));
  };

  const items = savedItems(appConfig?.storageMode);

  /** Updates the open project in place. Undo puts back the stored row it replaced. */
  const updateProject = async (open: OpenProject) => {
    const current = config;
    setSaving(true);
    try {
      const before = (await items.listProjects()).find((x) => x.id === open.id);
      const p = await items.saveProject(before ? { id: open.id, config: current } : { title: open.title, config: current });
      // Another video may have been opened while this one was saving.
      if (editorStore.getState().project?.id === open.id) setProject({ id: p.id, title: p.title ?? null, saved: current });
      if (!before || p.id !== open.id) {
        showToast(t("projectSaved", { name: projectLabel(p, surahs, lang) }));
        return;
      }
      showToast(t("projectUpdated", { name: projectLabel(p, surahs, lang) }), {
        undo: async () => {
          const latest = (await items.listProjects()).find((x) => x.id === open.id);
          if (!latest) return;
          await items.putProject({ ...before, title: latest.title });
          const now = editorStore.getState();
          const cur = now.project;
          if (cur?.id === open.id) now.setProject({ ...cur, saved: open.saved });
        },
      });
    } catch (e) {
      showToast((e as Error).message, { error: true });
    } finally {
      setSaving(false);
    }
  };

  const onSave = () => {
    if (project) void updateProject(project);
    else setNaming(true);
  };

  const saveNamed = async (title: string) => {
    const before = editorStore.getState();
    const p = await items.saveProject({ title, config: before.config });
    const now = editorStore.getState();
    // Another video may have been opened while this one was saving.
    if (now.config === before.config && now.project?.id === before.project?.id) {
      setProject({ id: p.id, title: p.title ?? null, saved: before.config });
    }
    showToast(t("projectSaved", { name: projectLabel(p, surahs, lang) }));
  };

  /** Starts a fresh video from the default preset. Undo brings back the current one when it had unsaved work. */
  const startNew = async () => {
    const fallback = await defaultPreset(appConfig?.storageMode).catch((e: Error) => {
      showToast(e.message, { error: true });
      return undefined;
    });
    const snapshot = takeSnapshot(editorStore.getState());
    newVideo(fallback?.settings);
    if (hasUnsavedWork(snapshot)) showToast(t("newVideoStarted"), { undo: () => undoTo(editorStore, snapshot) });
  };

  const applyMedia = (m: MediaResult) => {
    const inList = isInList(config.backgrounds, m);
    bgUpdate((c) => pickBackground(c, m));
    if (!(config.backgroundChange && inList)) rememberMedia(m, appConfig?.storageMode);
  };

  const addAgain = (m: MediaResult) => {
    bgUpdate((c) => appendBackground(c, m));
    rememberMedia(m, appConfig?.storageMode);
  };

  /** Removes a row; undo puts back just that background, unless another video has since been opened, then it restores the whole snapshot. */
  const removeRow = (index: number) => {
    const count = config.backgrounds.length;
    pendingFocus.current = count > 1 ? { index: Math.min(index, count - 2), act: "remove" } : "browse";
    const segment = config.backgrounds[index];
    const snapshot = takeSnapshot(editorStore.getState());
    const key = videoKey;
    bgUpdate((c) => removeBackground(c, index));
    if (template || !segment) return;
    showToast(t("bgRemoved"), {
      undo: () => {
        if (editorStore.getState().videoKey === key) editorStore.getState().updateConfig((c) => insertBackground(c, index, segment));
        else undoTo(editorStore, snapshot);
      },
    });
  };

  /** Opens the part picker of a video row, and shows the part in use. */
  const partButton = (b: BackgroundSegment, index: number) => {
    const m = b.media;
    if (b.type !== "video" || !m) return null;
    return (
      <button
        type="button"
        className={`btn btn-quiet bg-part${m.trim ? " is-on" : ""}`}
        aria-label={`${t("partButton")}: ${localDigits(index + 1, lang)}`}
        onClick={() => setPreviewBg({ item: { ...m, type: "video" }, row: index })}
      >
        <Icon name="scissors" size={16} />
        {m.trim ? <bdi dir="ltr">{trimText(m.trim, lang)}</bdi> : t("partButton")}
      </button>
    );
  };

  /** Adds each upload as it finishes; if another video was opened meanwhile, the rest are not added to it. */
  const onUpload = async (files: File[]) => {
    const key = videoStore.getState().videoKey;
    const failure = await library.uploadAll(files, (m) => {
      if (videoStore.getState().videoKey !== key) return;
      bgUpdate((c) => addBackgrounds(c, [m]));
      rememberMedia(m, appConfig?.storageMode);
    });
    if (failure) setError(failure.message);
  };

  // The newest job for exactly this video; any change to the settings is a new video that can be queued.
  const jobConfig = useMemo(
    () => (config.export === "png" ? { ...config, pngAyah: selectedAyah ?? `${config.surah}:${config.from}` } : config),
    [config, selectedAyah],
  );
  const configHash = useMemo(() => hashConfig(jobConfig), [jobConfig]);
  const job = jobs.find((j) => j.configHash === configHash);
  const rendering = job && isActive(job) ? job : undefined;
  const created = job?.status === "done" && job.outputUrl ? job : undefined;
  const othersActive = jobs.filter((j) => isActive(j) && j !== job).length;
  const progress = Math.round((rendering?.progress ?? 0) * 100);
  const caption = useCaption(config);
  const selectedBg = config.backgrounds[0];
  const several = Boolean(config.backgroundChange);
  const attributions = [...new Set(config.backgrounds.map((b) => b.media?.attribution).filter((a): a is string => Boolean(a)))];
  const bgKeys = rowKeys(config.backgrounds);
  /** Only a timeline with the recitation loaded: the draft's lengths are guesses, too rough to show as times. */
  const timeline = isComposed ? composed?.result.timeline : undefined;
  /** Where each background is on screen; undefined until the exact timeline is known. */
  const playSpans = useMemo(
    () => (timeline && several && config.backgrounds.length > 1 ? backgroundSpans({ timeline, config }) : undefined),
    [timeline, config, several],
  );
  /** Every position of the item, e.g. "1، 4" in Arabic. */
  const orderOf = (m: MediaResult) => {
    const hits = positionsOf(config.backgrounds, m);
    if (!hits.length) return undefined;
    return hits.map((i) => localDigits(i + 1, lang)).join(lang === "ar" ? "، " : ", ");
  };
  const style = (patch: Partial<VideoConfig["style"]>) => setNested("style", { ...config.style, ...patch });
  const audio = (patch: Partial<VideoConfig["audio"]>) => setNested("audio", { ...config.audio, ...patch });
  const timing = (patch: Partial<VideoConfig["timing"]>) => setNested("timing", { ...config.timing, ...patch });
  const view: VideoMode = config.mode === "phrases" ? "phrases" : isMushafMode(config.mode) ? "mushafPage" : "ayah";
  const highlighting = needsWordTimings(config.mode);
  const highlightMode = withWordHighlight(view);
  const highlightBlocker = !canUseMode(highlightMode, caps)
    ? t("connectQul")
    : missing.reciter
      ? t("pickTimedReciter")
      : !reciterTimed
        ? t("needsWordTimings")
        : undefined;
  const pickView = (v: VideoMode) => {
    if (v === "phrases") {
      setConfig({ mode: "phrases" });
      return;
    }
    const lit = withWordHighlight(v);
    setConfig({ mode: highlighting && canUseMode(lit, caps) ? lit : v });
  };
  const viewBlocker = !canUseMode(view, caps) ? t("connectQul") : undefined;

  const previewPlayer = (size: { width: number; height: number }, active: boolean) =>
    shown ? (
      <div className="player">
        <Player
          component={AutoAyahComposition}
          inputProps={{
            timeline: shown.timeline,
            config: shown.config,
            surahName: shown.surahName,
            tafsirName: shown.tafsirName,
            translationName: shown.translationName,
            basmala: shown.basmala,
            surahNames: shown.surahNames,
            mushafPages: shown.mushafPages,
          }}
          durationInFrames={Math.max(1, shown.timeline.totalFrames)}
          fps={shown.timeline.fps}
          compositionWidth={shown.timeline.width}
          compositionHeight={shown.timeline.height}
          style={size}
          ref={active ? player : undefined}
          acknowledgeRemotionLicense
          controls={isComposed}
          clickToPlay={isComposed}
        />
      </div>
    ) : !missing.surah ? (
      <div className="player-placeholder" style={size}>
        <Rosette size={40} />
        <span>{t("loadingPreview")}</span>
      </div>
    ) : (
      <div className="player-placeholder start" style={size} dir={lang === "ar" ? "rtl" : "ltr"}>
        <Rosette size={40} />
        <strong>{t("startTitle")}</strong>
        {panel !== "ayat" ? (
          <button type="button" className="btn btn-quiet" onClick={() => setPanel("ayat")}>
            {t("startChoose")}
          </button>
        ) : null}
      </div>
    );

  return (
    <div className="editor">
      <section className="stage" aria-label={t("preview")}>
        <div className="stage-toolbar">
          <span className="stage-toolbar-label">{t("preview")}</span>
          <button
            type="button"
            className="icon-btn stage-fs-btn"
            aria-label={t("fullscreenPreview")}
            title={t("fullscreenPreview")}
            onClick={() => setFullscreenPreview(true)}
          >
            <Icon name="expand" size={20} />
          </button>
        </div>
        <div className="stage-player" ref={stage}>
          {/* Remotion AbsoluteFill breaks under document dir=rtl — keep player LTR-isolated */}
          <div className="preview-stage" dir="ltr">
            {fullscreenPreview ? (
              <button type="button" className="player-placeholder" style={playerStyle} onClick={() => setFullscreenPreview(false)}>
                <Icon name="collapse" size={22} />
                <span>{t("exitFullscreenPreview")}</span>
              </button>
            ) : (
              previewPlayer(playerStyle, true)
            )}
          </div>
        </div>

        {configError || error || draftError || shown?.warnings?.length ? (
          <div className="notices" role="status">
            {configError ? <p className="notice error">{configError}</p> : null}
            {draftError ? <p className="notice error">{draftError}</p> : null}
            {error ? <p className="notice error">{error}</p> : null}
            {shown?.warnings?.map((w) => (
              <p key={w} className="notice warn">
                {w}
              </p>
            ))}
          </div>
        ) : null}

        {slides?.length ? (
          <div className="timeline">
            <div className="timeline-head">
              <span className="timeline-title">
                {t("ayat")}{" "}
                <bdi className="timeline-total">{isComposed ? clock(totalSeconds) : localDigits(slides.length, lang)}</bdi>
              </span>
              <span className="timeline-hint">{isComposed ? t("timelineHint") : t("liveHint")}</span>
              {isComposed ? null : (
                <button type="button" className="btn btn-quiet btn-sm play-btn" disabled={composing} onClick={() => void compose()}>
                  {composing ? <Rosette size={16} /> : <Icon name="play" size={16} />}
                  {composing ? t("composing") : missing.reciter ? t("chooseReciterToPlay") : t("playRecitation")}
                </button>
              )}
            </div>
            <div className="ayah-strip" ref={strip} aria-label={t("ayat")}>
              {slides.map((s, i, all) => {
                const ref = slideRef(s);
                const k = ayahKey(ref.surah, ref.ayah);
                const held = holdOverride(config.timing, ref.surah, ref.ayah, config.surah) != null;
                const surahName = previewSpans ? surahTitle(surahs, ref.surah, lang) : undefined;
                const newSurah = i > 0 && slideRef(all[i - 1]!).surah !== ref.surah;
                return (
                  <Fragment key={k}>
                    {newSurah ? (
                      <span className="surah-break" aria-hidden>
                        {surahName}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className={`ayah-seg${selectedAyah === k ? " on" : ""}${playingAyah === k ? " playing" : ""}`}
                      style={{ flexGrow: s.durationInSeconds }}
                      aria-pressed={selectedAyah === k}
                      title={surahName}
                      aria-label={`${surahName ? `${surahName} ` : ""}${t("ayahN", { n: s.ayah.number })}${
                        isComposed ? `, ${t("seconds", { n: s.durationInSeconds.toFixed(1) })}` : ""
                      }`}
                      onClick={() => {
                        player.current?.seekTo(shown ? settledFrame(shown, s) : restFrame(s));
                        setPlayingAyah(k);
                        setSelectedAyah(k);
                      }}
                    >
                      <Rosette size={30}>{localDigits(s.ayah.number, lang)}</Rosette>
                      {isComposed ? <span className="ayah-dur">{t("seconds", { n: s.durationInSeconds.toFixed(1) })}</span> : null}
                      {held ? <span className="held-dot" title={t("customHold")} /> : null}
                    </button>
                  </Fragment>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      <section className="inspector">
        <div className="tool-tabs" role="tablist" aria-label={t("tools")}>
          {TABS.map((tab) => (
            <button
              key={tab}
              ref={panel === tab ? activeTab : undefined}
              type="button"
              role="tab"
              aria-selected={panel === tab}
              className={panel === tab ? "on" : ""}
              onClick={() => setPanel(tab)}
            >
              {t(tab === "background" ? "background" : `tab_${tab}`)}
            </button>
          ))}
        </div>

        <div className="tool-body" ref={body} role="tabpanel">
          {panel === "ayat" && (
            <div className="fields">
              {template ? <p className="field-hint">{t("templateRangeHint")}</p> : <RangePicker />}
              <Section title={t("onScreen")}>
                <div className="views views-3" role="radiogroup" aria-label={t("mode")}>
                  {VIEWS.map((m) => {
                    const blocked = canUseMode(m, caps) ? undefined : t("connectQul");
                    return (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={view === m}
                        disabled={blocked != null}
                        title={blocked ?? t(`${m}Hint`)}
                        className={view === m ? "on" : ""}
                        onClick={() => pickView(m)}
                      >
                        {t(m)}
                      </button>
                    );
                  })}
                </div>
                <p className="field-hint">{viewBlocker ?? t(`${view}Hint`)}</p>
                {view !== "phrases" ? (
                  <>
                    <div className="switches">
                      <Switch
                        label={t("wordHighlight")}
                        checked={highlighting}
                        disabled={!highlighting && highlightBlocker != null}
                        title={highlightBlocker}
                        onChange={(on) => setConfig({ mode: on ? highlightMode : view })}
                      />
                    </div>
                    {highlightBlocker ? <p className="field-hint">{highlightBlocker}</p> : null}
                    <SearchSelect
                      label={t("tafsir")}
                      value={config.tafsir ?? ""}
                      placeholder={t("none")}
                      options={[
                        { value: "", label: t("none") },
                        ...(config.tafsir && tafsirs.length && !tafsirs.some((x) => x.id === config.tafsir)
                          ? [{ value: config.tafsir, label: config.tafsir }]
                          : []),
                        ...tafsirs.map((x) => ({ value: x.id, label: x.name, group: languageName(x.language, lang) })),
                      ]}
                      onChange={(v) => setConfig({ tafsir: v || null })}
                    />
                    {config.tafsir ? (
                      <Slider
                        label={t("tafsirFontSize")}
                        min={24}
                        max={96}
                        value={config.style.tafsirFontSize}
                        onChange={(tafsirFontSize) => style({ tafsirFontSize })}
                      />
                    ) : null}
                  </>
                ) : null}
                <SearchSelect
                  label={t("translation")}
                  value={config.translation ?? ""}
                  placeholder={t("none")}
                  options={[
                    { value: "", label: t("none") },
                    ...(config.translation && translations.length && !translations.some((x) => x.id === config.translation)
                      ? [{ value: config.translation, label: config.translation }]
                      : []),
                    ...translations.map((x) => ({ value: x.id, label: x.name, group: languageName(x.language, lang) })),
                  ]}
                  onChange={(v) => setConfig({ translation: v || null })}
                />
                <Field label={t("basmala")} hint={t("basmalaHint")}>
                  <Select value={config.basmala} onChange={(e) => setConfig({ basmala: e.target.value as VideoConfig["basmala"] })}>
                    <option value="none">{t("none")}</option>
                    <option value="written">{t("basmalaWritten")}</option>
                    <option value="recited">{t("basmalaRecited")}</option>
                    <option value="soundOnly">{t("basmalaSoundOnly")}</option>
                  </Select>
                </Field>
                {config.translation && (view === "mushafPage" || view === "phrases") ? (
                  <Slider
                    label={t("translationFontSize")}
                    min={20}
                    max={80}
                    value={config.style.translationFontSize}
                    onChange={(translationFontSize) => style({ translationFontSize })}
                  />
                ) : null}
              </Section>
              {view === "phrases" ? (
                <Section title={t("phrasesSection")}>
                  <Slider
                    label={t("phraseWords")}
                    min={2}
                    max={12}
                    value={config.style.phraseWords ?? DEFAULT_PHRASE_WORDS}
                    onChange={(phraseWords) => style({ phraseWords })}
                  />
                  {!missing.reciter && !reciterTimed ? <p className="field-hint">{t("phrasesEstimated")}</p> : null}
                  {!template && phraseSlide ? (
                    <PhraseEditor
                      ayah={phraseSlide.ayah}
                      config={config}
                      onChange={setPhrase}
                      onSeek={(word) => {
                        if (phraseKey) pendingSeek.current = { key: phraseKey, word };
                      }}
                    />
                  ) : null}
                </Section>
              ) : null}
            </div>
          )}

          {panel === "recitation" && (
            <div className="fields">
              <SearchSelect
                label={t("reciter")}
                value={missing.reciter ? "" : config.reciter}
                placeholder={t("chooseReciter")}
                options={[
                  ...(!missing.reciter && reciters.length && !reciters.some((r) => r.id === config.reciter)
                    ? [{ value: config.reciter, label: config.reciter }]
                    : []),
                  ...reciters.map((r) => ({
                    value: r.id,
                    label: (lang === "ar" && r.nameAr) || r.name,
                    group: r.hasWordTimings ? t("recitersTimed") : t("recitersOther"),
                    keywords: `${r.name} ${r.nameAr ?? ""}`,
                  })),
                ]}
                onChange={(reciter) => setConfig({ reciter })}
              />

              <Section title={t("pacing")}>
                <Segmented
                  value={config.timing.mode}
                  onChange={(mode) => timing({ mode })}
                  options={[
                    { value: "continuous", label: t("continuous") },
                    { value: "reading", label: t("reading") },
                  ]}
                />
                {config.timing.mode === "reading" ? (
                  <Group label={t("speed")}>
                    <Segmented
                      value={config.timing.readingSpeed}
                      onChange={(readingSpeed) => timing({ readingSpeed })}
                      options={[
                        { value: "fast", label: t("fast") },
                        { value: "slow", label: t("slow") },
                        { value: "verySlow", label: t("verySlow") },
                      ]}
                    />
                  </Group>
                ) : null}
                {selectedRef ? (
                  <Field
                    label={
                      multiSurah
                        ? `${surahTitle(surahs, selectedRef[0], lang)} · ${t("holdAyah", { n: selectedRef[1] })}`
                        : t("holdAyah", { n: selectedRef[1] })
                    }
                  >
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step={0.5}
                      value={holdOverride(config.timing, selectedRef[0], selectedRef[1], config.surah) ?? ""}
                      onChange={(e) => {
                        const v = e.target.value === "" ? undefined : Number(e.target.value);
                        const ayahOverrides = { ...config.timing.ayahOverrides };
                        if (selectedRef[0] === config.surah) delete ayahOverrides[String(selectedRef[1])];
                        if (v == null || Number.isNaN(v)) delete ayahOverrides[selectedAyah!];
                        else ayahOverrides[selectedAyah!] = { holdSeconds: v };
                        timing({ ayahOverrides });
                      }}
                    />
                  </Field>
                ) : (
                  <p className="field-hint">{t("selectAyahHint")}</p>
                )}
              </Section>

              <Section title={t("soundMix")}>
                <Slider
                  label={t("recitationVolume")}
                  min={0}
                  max={1}
                  step={0.05}
                  value={config.audio.recitationVolume}
                  display={percent(config.audio.recitationVolume)}
                  onChange={(recitationVolume) => audio({ recitationVolume })}
                />
                <Field label={t("ambience")}>
                  <Select value={config.audio.ambienceId ?? ""} onChange={(e) => audio({ ambienceId: e.target.value || null })}>
                    <option value="">{t("none")}</option>
                    {AMBIENCE_PRESETS.map((a) => (
                      <option key={a.id} value={a.id}>
                        {lang === "ar" ? a.nameAr : a.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                {config.audio.ambienceId ? (
                  <Slider
                    label={t("ambienceVolume")}
                    min={0}
                    max={1}
                    step={0.05}
                    value={config.audio.ambienceVolume}
                    display={percent(config.audio.ambienceVolume)}
                    onChange={(ambienceVolume) => audio({ ambienceVolume })}
                  />
                ) : null}
                {selectedBg?.type === "video" ? (
                  <>
                    <div className="switches">
                      <Switch
                        label={t("bgSound")}
                        checked={config.audio.backgroundVideoSound}
                        onChange={(backgroundVideoSound) => audio({ backgroundVideoSound })}
                      />
                    </div>
                    {config.audio.backgroundVideoSound ? (
                      <Slider
                        label={t("bgVolume")}
                        min={0}
                        max={1}
                        step={0.05}
                        value={config.audio.backgroundVideoVolume}
                        display={percent(config.audio.backgroundVideoVolume)}
                        onChange={(backgroundVideoVolume) => audio({ backgroundVideoVolume })}
                      />
                    ) : null}
                  </>
                ) : null}
              </Section>
            </div>
          )}

          {panel === "look" && (
            <div className="fields">
              <Group label={t("aspect")}>
                <div className="ratios" role="radiogroup">
                  {Object.entries(ASPECT_RATIOS).map(([k, v]) => (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={config.aspectRatio === k}
                      className={config.aspectRatio === k ? "on" : ""}
                      title={v.label}
                      onClick={() => setConfig({ aspectRatio: k as VideoConfig["aspectRatio"] })}
                    >
                      <span className="ratio-shape" style={{ aspectRatio: `${v.width} / ${v.height}` }} />
                      <strong>{k}</strong>
                      <small>{v.label.split(" / ")[0]}</small>
                    </button>
                  ))}
                </div>
              </Group>

              <Section title={t("pageLook")}>
                <Segmented
                  value={config.style.theme}
                  onChange={(theme) => style({ theme })}
                  options={[
                    { value: "light", label: t("light") },
                    { value: "dark", label: t("dark") },
                  ]}
                />
                {view !== "phrases" ? (
                  <>
                    <Group label={t("mushafPaper")}>
                      <Segmented
                        value={config.style.mushafPaper}
                        onChange={(mushafPaper) => style({ mushafPaper })}
                        options={PAPERS.map((value) => ({ value, label: t(`paper_${value}`) }))}
                      />
                    </Group>
                    <Group label={t("mushafFrame")}>
                      <Segmented
                        value={config.style.mushafFrame}
                        onChange={(mushafFrame) => style({ mushafFrame })}
                        options={FRAMES.map((value) => ({ value, label: t(`frame_${value}`) }))}
                      />
                    </Group>
                  </>
                ) : null}
                {isMushafMode(config.mode) ? (
                  <>
                    <Group label={t("mushafView")}>
                      <Segmented
                        value={config.style.mushafView}
                        onChange={(mushafView) => style({ mushafView })}
                        options={[
                          { value: "page", label: t("mushafView_page") },
                          { value: "follow", label: t("mushafView_follow") },
                        ]}
                      />
                    </Group>
                    <p className="field-hint">{t("mushafViewHint")}</p>
                    {config.style.mushafView === "follow" ? (
                      <Slider
                        label={t("mushafFollowLines")}
                        min={4}
                        max={12}
                        value={config.style.mushafFollowLines}
                        onChange={(mushafFollowLines) => style({ mushafFollowLines })}
                      />
                    ) : null}
                    <div className="switches">
                      <Switch
                        label={t("mushafCompact")}
                        checked={config.style.mushafCompact}
                        onChange={(mushafCompact) => style({ mushafCompact })}
                      />
                      <Switch label={t("mushafHd")} checked={config.style.mushafHd} onChange={(mushafHd) => style({ mushafHd })} />
                    </div>
                  </>
                ) : null}
                <Group label={t("transition")}>
                  <Segmented
                    value={config.style.transition}
                    onChange={(transition) => style({ transition })}
                    options={TRANSITIONS.map((value) => ({ value, label: t(`transition_${value}`) }))}
                  />
                </Group>
              </Section>

              <Section title={t("ayat")}>
                {isMushafMode(config.mode) ? (
                  <p className="field-hint">{t("fontSizeMushafHint")}</p>
                ) : (
                  <Slider label={t("fontSize")} min={32} max={120} value={config.style.fontSize} onChange={(fontSize) => style({ fontSize })} />
                )}
                <div className="switches">
                  {view !== "phrases" ? (
                    <Switch label={t("tajweedColors")} checked={config.style.tajweed} onChange={(tajweed) => style({ tajweed })} />
                  ) : null}
                  <Switch label={t("watermark")} checked={config.style.showWatermark} onChange={(showWatermark) => style({ showWatermark })} />
                </div>
                {config.style.showWatermark ? (
                  <Field label={t("watermarkText")}>
                    <input value={config.style.watermarkText} maxLength={60} onChange={(e) => style({ watermarkText: e.target.value })} />
                  </Field>
                ) : null}
              </Section>

              <Section title={t("colors")}>
                <div className="color-picks">
                  {(
                    [
                      ["primaryColor", t("primaryColor")],
                      ["accentColor", t("accentColor")],
                      ["cardColor", t("cardColor")],
                    ] as const
                  ).map(([k, label]) => (
                    <label key={k} className="color-pick">
                      <input type="color" value={config.style[k]} onChange={(e) => style({ [k]: e.target.value })} />
                      <span className="color-pick-meta">
                        <span className="color-pick-label">{label}</span>
                        <span className="color-pick-hex">{config.style[k]}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </Section>
            </div>
          )}

          {panel === "background" && (
            <div className="fields" ref={bgFields}>
              {template ? <p className="field-hint">{t("templateBgHint")}</p> : null}
              <Segmented
                label={t("background")}
                value={several ? "several" : "one"}
                onChange={(v) => {
                  if ((v === "several") !== several) bgUpdate((c) => setSeveral(c, v === "several"));
                }}
                options={[
                  { value: "one", label: t("bgOne") },
                  { value: "several", label: t("bgSeveral") },
                ]}
              />
              <div className="bg-head" ref={bgHead}>
                <div ref={bgSwitch}>
                  <Segmented
                    value={shownBgView}
                    onChange={switchBgView}
                    options={[
                      { value: "browse", label: t("bgBrowse") },
                      { value: "edit", label: mediaCount ? t("bgEditCount", { n: localDigits(mediaCount, lang) }) : t("bgEdit") },
                    ]}
                  />
                </div>
              </div>
              {shownBgView === "browse" ? (
                <div className="bg-view" ref={browseRef}>
                  <div className="bg-tools">
              <form
                className="media-search"
                role="search"
                onSubmit={(e) => {
                  e.preventDefault();
                  bgViewStart("browse");
                  void library.search(mediaQuery, portraitFrame);
                }}
              >
                <input
                  type="search"
                  value={mediaQuery}
                  placeholder={t("mediaSearchPlaceholder")}
                  aria-label={t("mediaSearchPlaceholder")}
                  onChange={(e) => {
                    setMediaQuery(e.target.value);
                    if (!e.target.value.trim() && library.query) void library.search("", portraitFrame);
                  }}
                />
                <button type="submit" className="btn btn-quiet" disabled={library.searching}>
                  {t("search")}
                </button>
                <label className="btn btn-quiet media-upload" title={t("upload")} aria-disabled={library.uploading ? true : undefined}>
                  <Icon name="upload" size={18} />
                  <input
                    type="file"
                    accept="image/*,video/*"
                    aria-label={t("upload")}
                    multiple={several}
                    disabled={!!library.uploading}
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      if (files.length) void onUpload(files);
                    }}
                  />
                </label>
              </form>
                    <UploadHint uploading={library.uploading} />
                    <div className="media-kinds">
              <Segmented
                value={library.mediaKind}
                onChange={(kind) => {
                  library.setMediaKind(kind);
                  bgViewStart("browse");
                }}
                options={[
                  { value: "image", label: t("images") },
                  { value: "video", label: t("videos") },
                ]}
              />
                      <FavouritesButton library={library} />
                    </div>
                  </div>
                  {several && !mediaCount ? <p className="field-hint">{t("bgBrowseHint")}</p> : null}
              {library.mediaNote ? <p className="notice warn">{library.mediaNote}</p> : null}
              {library.mediaNote && library.mediaKind === "video" && /settings/i.test(library.mediaNote) ? (
                <Link className="btn btn-quiet" to="/settings">
                  {t("openSettings")}
                </Link>
              ) : null}
              {library.query && !library.searching && !library.media.length && !library.mediaNote ? (
                <p className="field-hint">{t("mediaNoResults")}</p>
              ) : null}
              <MediaSections
                library={library}
                isSelected={(m) => isInList(config.backgrounds, m)}
                orderOf={several ? orderOf : undefined}
                onAddAgain={several ? addAgain : undefined}
                partOf={(m) => config.backgrounds[positionsOf(config.backgrounds, m).at(-1) ?? -1]?.media?.trim}
                onPart={(m) => {
                  bgUpdate((c) => setTrim(c, positionsOf(c.backgrounds, m).at(-1) ?? -1, m.trim, m.duration));
                  library.rememberPart(m);
                }}
                actionLabel={(_m, on) => (several ? t(on ? "removeBackground" : "addBackground") : t(on ? "selectedBackground" : "useBackground"))}
                actionDisabled={(_m, on) => !several && on}
                onPick={applyMedia}
                isFavourite={library.isFavourite}
                onFavourite={library.toggleFavourite}
              />
              <p className="field-hint">
                {t("peopleFiltered")} {t("mediaSaved")}
              </p>
                </div>
              ) : (
                <div className="bg-view" ref={editRef}>
                  {mediaCount === 0 ? (
                    <>
                      <p className="field-hint">{t("bgEmpty")}</p>
                      <button type="button" className="btn btn-quiet" onClick={() => switchBgView("browse")}>
                        {t("bgBrowse")}
                      </button>
                    </>
                  ) : null}
                  {!several ? (
                    <>
                      <div className="btn-row">
                        <button type="button" className={`btn btn-quiet${!selectedBg ? " is-on" : ""}`} onClick={() => setNested("backgrounds", [])}>
                          {t("solidColor")}
                        </button>
                        <button
                          type="button"
                          className={`btn btn-quiet${selectedBg?.type === "gradient" ? " is-on" : ""}`}
                          onClick={() =>
                            setNested("backgrounds", [
                              { type: "gradient", fromAyah: config.from, toAyah: config.to, gradient: [config.style.cardColor, "#ffffff"] },
                            ])
                          }
                        >
                          {t("gradient")}
                        </button>
                      </div>
                      {selectedBg?.media && (selectedBg.type === "image" || selectedBg.type === "video") ? (
                        <ol className="bg-list">
                          <li className="bg-row single">
                            <button
                              type="button"
                              className="bg-thumb"
                              aria-label={t("previewMedia")}
                              title={t("previewMedia")}
                              onClick={() => setPreviewBg({ item: { ...selectedBg.media!, type: selectedBg.type === "video" ? "video" : "image" }, row: 0 })}
                            >
                              {selectedBg.media.previewUrl || selectedBg.type !== "video" ? (
                                <img src={selectedBg.media.previewUrl ?? selectedBg.media.url} alt="" loading="lazy" />
                              ) : (
                                <video src={selectedBg.media.url} preload="metadata" muted playsInline />
                              )}
                            </button>
                            <span className="bg-text">
                              {t(selectedBg.type === "video" ? "bgVideo" : "bgPhoto")}
                              {selectedBg.media.photographer ? ` · ${selectedBg.media.photographer}` : ""}
                            </span>
                            <button
                              type="button"
                              data-act="remove"
                              className="btn btn-quiet bg-icon"
                              aria-label={t("removeBackgroundN", { n: localDigits(1, lang) })}
                              title={t("removeBackgroundN", { n: localDigits(1, lang) })}
                              onClick={() => {
                                pendingFocus.current = "browse";
                                bgUpdate((c) => removeBackground(c, 0));
                              }}
                            >
                              <Icon name="close" size={18} />
                            </button>
                          </li>
                        </ol>
                      ) : null}
                    </>
                  ) : (
                    <>
                      {mediaCount ? <p className="field-hint">{t("bgSeveralHint")}</p> : null}
                      {playSpans && timeline ? (
                        <BackgroundTimeline
                          spans={playSpans}
                          backgrounds={config.backgrounds}
                          fps={timeline.fps}
                          totalFrames={timeline.totalFrames}
                          lang={lang}
                          onPick={(index, frame) => {
                            player.current?.seekTo(frame);
                            const row = bgList.current?.children[index] as HTMLElement | undefined;
                            row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                            setFlashRow(index);
                          }}
                        />
                      ) : several && !template && config.backgrounds.length >= 2 ? (
                        <button type="button" className="btn btn-quiet btn-sm" disabled={composing} onClick={() => void compose(false)}>
                          {t(composing ? "composing" : "showTiming")}
                        </button>
                      ) : null}
                      {config.backgrounds.length ? (
                        <ol className={`bg-list${sort.drag ? " sorting" : ""}`} ref={bgList}>
                          {config.backgrounds.map((b, i) => {
                            const m = b.media;
                            if (!m) return null;
                            const n = localDigits(i + 1, lang);
                            const last = i === config.backgrounds.length - 1;
                            const times = playSpans && timeline ? playTimes(playSpans, i, timeline.fps) : undefined;
                            return (
                              <li
                                key={bgKeys[i]}
                                data-index={i}
                                className={`bg-row${config.backgrounds.length > 1 ? " sortable" : ""}${sort.drag?.from === i ? " dragging" : ""}${flashRow === i ? " flash" : ""}`}
                                onAnimationEnd={() => setFlashRow(undefined)}
                                style={sort.rowStyle(i)}
                                onPointerDown={(e) => sort.onPointerDown(e, i)}
                              >
                                {config.backgrounds.length > 1 ? (
                                  <span className="bg-grip" title={t("dragToReorder")} aria-hidden="true">
                                    <Icon name="grip" size={18} />
                                  </span>
                                ) : null}
                                <span className="bg-num">{n}</span>
                                <button type="button" className="bg-thumb" aria-label={t("previewMedia")} title={t("previewMedia")} onClick={() => setPreviewBg({ item: { ...m, type: b.type === "video" ? "video" : "image" }, row: i })}>
                                  {m.previewUrl || b.type !== "video" ? (
                                    <img src={m.previewUrl ?? m.url} alt="" loading="lazy" />
                                  ) : (
                                    <video src={m.url} preload="metadata" muted playsInline />
                                  )}
                                </button>
                                <span className="bg-text">
                                  <span className="bg-name">
                                    {t(b.type === "video" ? "bgVideo" : "bgPhoto")}
                                    {m.photographer ? ` · ${m.photographer}` : ""}
                                  </span>
                                  {times ? <PlayTimes ranges={times} lang={lang} /> : null}
                                </span>
                                <span className="bg-move">
                                  <button
                                    type="button"
                                    data-act="earlier"
                                    className="btn btn-quiet bg-icon"
                                    aria-label={t("moveEarlier", { n })}
                                    title={t("moveEarlier", { n })}
                                    disabled={i === 0}
                                    onClick={() => {
                                      pendingFocus.current = { index: i - 1, act: "earlier" };
                                      bgUpdate((c) => moveBackground(c, i, -1));
                                    }}
                                  >
                                    <Icon name="up" size={18} />
                                  </button>
                                  <button
                                    type="button"
                                    data-act="later"
                                    className="btn btn-quiet bg-icon"
                                    aria-label={t("moveLater", { n })}
                                    title={t("moveLater", { n })}
                                    disabled={last}
                                    onClick={() => {
                                      pendingFocus.current = { index: i + 1, act: "later" };
                                      bgUpdate((c) => moveBackground(c, i, 1));
                                    }}
                                  >
                                    <Icon name="down" size={18} />
                                  </button>
                                </span>
                                <button
                                  type="button"
                                  data-act="duplicate"
                                  className="btn btn-quiet bg-icon"
                                  aria-label={t("duplicateBackground", { n })}
                                  title={t("duplicateBackground", { n })}
                                  onClick={() => {
                                    pendingFocus.current = { index: i + 1, act: "duplicate" };
                                    bgUpdate((c) => duplicateBackground(c, i));
                                  }}
                                >
                                  <Icon name="copy" size={18} />
                                </button>
                                <button
                                  type="button"
                                  data-act="remove"
                                  className="btn btn-quiet bg-icon"
                                  aria-label={t("removeBackgroundN", { n })}
                                  title={t("removeBackgroundN", { n })}
                                  onClick={() => removeRow(i)}
                                >
                                  <Icon name="close" size={18} />
                                </button>
                                {config.backgrounds.length > 1 ? null : partButton(b, i)}
                                {config.backgrounds.length > 1 ? (
                                  <BackgroundPlay
                                    n={n}
                                    config={config}
                                    background={b}
                                    lang={lang}
                                    selectedAyah={selectedAyah}
                                    cut={isCutShort(b, times ?? [])}
                                    onChange={(play) => bgUpdate((c) => setPlay(c, i, play))}
                                  >
                                    {partButton(b, i)}
                                  </BackgroundPlay>
                                ) : null}
                              </li>
                            );
                          })}
                        </ol>
                      ) : null}
                    </>
                  )}
              {several && config.backgrounds.length >= 2 ? (
                <Group label={t("bgChange")}>
                  <Segmented
                    value={config.backgroundChange?.by ?? "seconds"}
                    onChange={(by) => {
                      if (by !== (config.backgroundChange?.by ?? "seconds")) bgUpdate((c) => ({ backgroundChange: { by, seconds: c.backgroundChange?.seconds ?? 8 } }));
                    }}
                    options={[
                      { value: "seconds", label: t("bgBySeconds") },
                      { value: "end", label: t("bgByEnd") },
                      { value: "ayah", label: t("bgByAyah") },
                    ]}
                  />
                  {config.backgrounds.some((b) => b.play) ? <p className="field-hint">{t("playGeneralHint")}</p> : null}
                  {config.backgroundChange?.by === "end" ? <p className="field-hint">{t("bgByEndHint")}</p> : null}
                  {config.backgroundChange?.by === "ayah" ? <p className="field-hint">{t("bgByAyahHint")}</p> : null}
                  {config.backgroundChange?.by === "seconds" || (config.backgroundChange?.by === "end" && config.backgrounds.some((b) => !b.media?.duration)) ? (
                    <>
                      <Slider
                        label={t(config.backgroundChange.by === "end" ? "bgPhotoSeconds" : "bgSeconds")}
                        min={3}
                        max={30}
                        step={1}
                        value={config.backgroundChange?.seconds ?? 8}
                        display={t("bgSecondsValue", { n: localDigits(config.backgroundChange?.seconds ?? 8, lang) })}
                        onChange={(seconds) => bgUpdate((c) => ({ backgroundChange: { by: c.backgroundChange?.by ?? "seconds", seconds } }))}
                      />
                      {config.backgroundChange.by === "seconds" ? <p className="field-hint">{t("bgSecondsHint")}</p> : null}
                    </>
                  ) : null}
                </Group>
              ) : null}
              {attributions.length ? <p className="field-hint">{attributions.join(" · ")}</p> : null}
              {selectedBg?.type === "image" || selectedBg?.type === "video" ? (
                <>
                  {view !== "phrases" ? (
                    <>
                      <div className="switches">
                        <Switch label={t("mediaPanel")} checked={config.style.mediaPanel} onChange={(mediaPanel) => style({ mediaPanel })} />
                      </div>
                      {config.style.mediaPanel ? (
                        <Section title={t("mediaPanel")}>
                          <Group label={t("mediaPanelColor")}>
                            <Segmented
                              value={config.style.mediaPanelColor}
                              onChange={(mediaPanelColor) => style({ mediaPanelColor })}
                              options={(["auto", "white", "black"] as const).map((value) => ({
                                value,
                                label: t(`panel_${value}`),
                              }))}
                            />
                          </Group>
                          <Slider
                            label={t("mediaPanelOpacity")}
                            min={0}
                            max={1}
                            step={0.05}
                            value={1 - config.style.mediaPanelOpacity}
                            display={percent(1 - config.style.mediaPanelOpacity)}
                            onChange={(transparent) => style({ mediaPanelOpacity: 1 - transparent })}
                          />
                          <button
                            type="button"
                            className="btn btn-quiet"
                            onClick={() => style({ mediaPanelColor: "auto", mediaPanelOpacity: 0.9 })}
                          >
                            {t("mediaPanelReset")}
                          </button>
                        </Section>
                      ) : null}
                    </>
                  ) : null}
                  <Slider
                    label={t("mediaDim")}
                    min={0}
                    max={0.9}
                    step={0.05}
                    value={config.style.mediaDim ?? (view === "phrases" ? DEFAULT_PHRASE_DIM : 0)}
                    display={percent(config.style.mediaDim ?? (view === "phrases" ? DEFAULT_PHRASE_DIM : 0))}
                    onChange={(mediaDim) => style({ mediaDim })}
                  />
                </>
              ) : null}
                </div>
              )}
            </div>
          )}

          {previewBg ? (
            <MediaPreview
              item={previewBg.item}
              action={t("partDone")}
              disabled={false}
              onPick={(m) => {
                const changed = !sameTrim(m.trim, previewBg.item.trim);
                if (changed || (m.duration && !previewBg.item.duration)) bgUpdate((c) => setTrim(c, previewBg.row, m.trim, m.duration));
                if (changed) library.rememberPart(m);
              }}
              onRemove={() => removeRow(previewBg.row)}
              onAddAgain={
                several
                  ? (m) => {
                      bgUpdate((c) => setTrim({ ...c, ...duplicateBackground(c, previewBg.row) }, previewBg.row + 1, m.trim));
                      rememberMedia(m, appConfig?.storageMode);
                    }
                  : undefined
              }
              favourite={library.isFavourite(previewBg.item)}
              onFavourite={library.toggleFavourite}
              onClose={() => setPreviewBg(undefined)}
            />
          ) : null}

          {panel === "presets" && <PresetsPanel />}
        </div>
      </section>

      <footer className="action-bar">
        {!template && created?.outputUrl && dismissedResult !== created.id ? (
          <div className="result">
            {/\.(mp4|webm)$/.test(created.outputUrl) ? (
              <video src={created.outputUrl} poster={thumbUrl(created)} preload="none" controls playsInline />
            ) : null}
            {created.outputUrl.endsWith(".png") ? <img src={created.outputUrl} alt="" /> : null}
            <div className="result-text">
              <strong>{t("ready")}</strong>
              <a
                className="btn btn-quiet"
                href={downloadHref(created.outputUrl, downloadName(caption.title, created.outputUrl))}
                download={downloadName(caption.title, created.outputUrl)}
              >
                <Icon name="download" size={18} />
                {t("download")}
              </a>
              {/\.(mp4|webm)$/.test(created.outputUrl) ? <PublishToYouTube job={created} /> : null}
              <CaptionCopy config={config} />
            </div>
            <button type="button" className="icon-btn" aria-label={t("close")} onClick={() => setDismissedResult(created.id)}>
              <Icon name="close" size={18} />
            </button>
          </div>
        ) : null}
        <div className="action-row">
          <div className="action-info">
            {rendering ? (
              <>
                <span className="action-status">
                  {rendering.status === "queued" && rendering.queuePosition
                    ? t("queued", { pos: rendering.queuePosition })
                    : `${t("rendering")} ${progress}%`}
                  {othersActive ? (
                    <Link className="queue-link" to="/renders">
                      {t("otherRenders", { n: othersActive })}
                    </Link>
                  ) : null}
                </span>
                <span className="progress">
                  <span style={{ width: `${progress}%` }} />
                </span>
              </>
            ) : (
              <span className="project-name" title={missing.surah ? undefined : name}>
                {missing.surah ? (
                  <span className="project-sub">{t("startTitle")}</span>
                ) : (
                  <>
                    {project?.title ? <strong dir="auto">{project.title} </strong> : null}
                    {division ? <strong>{division} </strong> : null}
                    <bdi dir={lang === "ar" ? "rtl" : "ltr"}>{rangeText(config, surahs, lang)}</bdi>
                    <span className="project-sub">
                      {missing.reciter
                        ? t("needReciter")
                        : job?.status === "failed"
                          ? `${t("status_failed")}: ${job.error ?? ""}`
                          : `${t(config.mode)} · ${config.aspectRatio}`}
                      {dirty ? ` · ${t("unsavedChanges")}` : null}
                      {othersActive ? (
                        <Link className="queue-link" to="/renders">
                          {t("otherRenders", { n: othersActive })}
                        </Link>
                      ) : null}
                    </span>
                  </>
                )}
              </span>
            )}
          </div>
          {template ? null : (
            <>
              <button
                type="button"
                className="btn btn-quiet"
                aria-label={t("newVideo")}
                title={t("newVideo")}
                onClick={() => void startNew()}
              >
                <Icon name="plus" size={18} />
                <span className="hide-xs">{t("newVideo")}</span>
              </button>
              {rendering ? (
                <button type="button" className="btn btn-quiet" onClick={() => void api.cancelJob(rendering.id).then(upsert)}>
                  {t("cancel")}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    aria-label={t("saveProject")}
                    title={t("saveProject")}
                    disabled={!ready || saving}
                    onClick={onSave}
                  >
                    <Icon name="save" size={18} />
                    <span className="hide-xs">{t("saveProject")}</span>
                  </button>
                  {project ? (
                    <button
                      type="button"
                      className="btn btn-quiet"
                      aria-label={t("saveAsNew")}
                      title={t("saveAsNew")}
                      disabled={!ready || saving}
                      onClick={() => setNaming(true)}
                    >
                      <Icon name="copy" size={18} />
                      <span className="hide-xs">{t("saveAsNew")}</span>
                    </button>
                  ) : null}
                </>
              )}
              <span className="select export-select">
                <select aria-label={t("exportFormat")} value={config.export} onChange={(e) => setConfig({ export: e.target.value as VideoConfig["export"] })}>
                  {EXPORTS.map((x) => (
                    <option key={x.value} value={x.value}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </span>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void generate().catch((e: Error) => setError(e.message))}
                disabled={!canCreate || Boolean(rendering || created)}
                title={rendering ? t("alreadyQueuedHint") : created ? t("alreadyCreatedHint") : undefined}
              >
                {rendering ? t("inQueue") : created ? t("created") : t("generate")}
              </button>
            </>
          )}
        </div>
      </footer>

      {naming ? (
        <NameDialog
          title={project ? t("saveAsNew") : t("saveProjectTitle")}
          label={t("name")}
          initial={rangeText(config, surahs, lang)}
          action={project ? t("saveAsNew") : t("saveProject")}
          onSubmit={saveNamed}
          onClose={() => setNaming(false)}
        />
      ) : null}

      {fullscreenPreview
        ? createPortal(
            <div className="preview-fs" role="dialog" aria-modal="true" aria-label={t("preview")}>
              <div className="preview-fs-bar">
                <span className="preview-fs-title">{t("preview")}</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t("exitFullscreenPreview")}
                  title={t("exitFullscreenPreview")}
                  onClick={() => setFullscreenPreview(false)}
                >
                  <Icon name="collapse" size={22} />
                </button>
              </div>
              <div className="preview-fs-body" dir="ltr">
                {previewPlayer(fullscreenStyle, true)}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
