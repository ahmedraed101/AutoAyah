import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PLATFORMS, type Job, type PlatformId, type Upload } from "@autoayah/core";
import { api } from "../api";
import { downloadHref, downloadName, useCaption, videoCaption } from "../caption";
import { useCatalog } from "../catalog";
import { CaptionCopy } from "../components/Caption";
import { askConfirm } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { NeedsDb } from "../components/NeedsDb";
import { PublishToYouTube } from "../components/PublishToYouTube";
import { Empty, SurahLabel } from "../components/SurahLabel";
import { UploadTicks } from "../components/UploadTicks";
import { ThumbnailDownload } from "../components/ThumbnailDownload";
import { VideoThumb } from "../components/VideoThumb";
import { matchesQuery, useSearchTexts } from "../search";
import { useSurahs } from "../surahs";

type Row = { job: Job; uploads: Upload[] };
type Filter = "all" | "none" | "missing";
type Sort = "new" | "old";

/** Rows mount a few at a time; a wall of video thumbnails is heavy for nothing. */
const PAGE = 24;

export function Published() {
  return (
    <NeedsDb>
      <PublishedBody />
    </NeedsDb>
  );
}

function PublishedBody() {
  const { t, i18n } = useTranslation();
  const surahs = useSurahs();
  const catalog = useCatalog();
  const [items, setItems] = useState<Row[]>([]);
  const [error, setError] = useState<string>();
  const [filter, setFilter] = useState<Filter>("all");
  const [platform, setPlatform] = useState<PlatformId>("youtube");
  const [sort, setSort] = useState<Sort>("new");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulkPlatform, setBulkPlatform] = useState<PlatformId>("youtube");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string>();

  const load = () =>
    void api
      .published()
      .then((res) => {
        setItems(res.items);
        setError(undefined);
      })
      .catch((e: Error) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const videos = useMemo(() => items.map((row) => row.job), [items]);
  const searchText = useSearchTexts(query, videos);

  const shown = items
    .filter((row) => {
      if (searchText && !matchesQuery(query, searchText.get(row.job.id) ?? "")) return false;
      if (filter === "none") return row.uploads.length === 0;
      if (filter === "missing") return !row.uploads.some((upload) => upload.platform === platform);
      return true;
    })
    .sort((a, b) => {
      const at = Date.parse(a.job.finishedAt ?? a.job.createdAt);
      const bt = Date.parse(b.job.finishedAt ?? b.job.createdAt);
      return sort === "new" ? bt - at : at - bt;
    });
  const visible = shown.slice(0, limit);
  const publishedCount = items.filter((row) => row.uploads.length > 0).length;

  const toggleSel = (id: string) =>
    setSel((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const bulkDownload = () => {
    for (const row of items.filter((item) => sel.has(item.job.id))) {
      if (!row.job.outputUrl) continue;
      const title = videoCaption(row.job.config, surahs, catalog, i18n.language).title;
      const a = document.createElement("a");
      a.download = downloadName(title, row.job.outputUrl);
      a.href = downloadHref(row.job.outputUrl, a.download);
      document.body.append(a);
      a.click();
      a.remove();
    }
  };

  const bulkMark = async () => {
    setBulkBusy(true);
    setBulkError(undefined);
    try {
      for (const id of sel) await api.setUpload({ jobId: id, platform: bulkPlatform });
      setSel(new Set());
      load();
    } catch (e) {
      setBulkError((e as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  /** Deletes exactly the videos the dialog counted, even if the selection changes while it is open. */
  const bulkDelete = async () => {
    const ids = [...sel];
    if (!(await askConfirm({ title: t("confirmDeleteVideos", { count: ids.length }), text: t("cannotUndo"), action: t("delete") }))) return;
    setBulkBusy(true);
    setBulkError(undefined);
    try {
      for (const id of ids) await api.deleteJob(id);
      setSel(new Set());
      load();
    } catch (e) {
      setBulkError((e as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1>{t("published")}</h1>
      </header>
      {items.length ? <p className="page-intro">{t("noPublishedHint")}</p> : null}
      {items.length ? (
        <p className="usage">
          {t("publishedStats", { total: items.length, published: publishedCount, waiting: items.length - publishedCount })}
        </p>
      ) : null}
      <div className="pub-tools">
        <label className="search">
          <Icon name="search" size={18} />
          <input
            value={query}
            placeholder={t("searchVideos")}
            aria-label={t("searchVideos")}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE);
            }}
          />
        </label>
        <span className="select">
          <select
            aria-label={t("sortLabel")}
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as Sort);
              setLimit(PAGE);
            }}
          >
            <option value="new">{t("sortNewest")}</option>
            <option value="old">{t("sortOldest")}</option>
          </select>
        </span>
        <span className="select">
          <select
            aria-label={t("filterAll")}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value as Filter);
              setLimit(PAGE);
            }}
          >
            <option value="all">{t("filterAll")}</option>
            <option value="none">{t("notUploaded")}</option>
            <option value="missing">{t("missingPlatform")}</option>
          </select>
        </span>
        {filter === "missing" ? (
          <span className="select">
            <select aria-label={t("missingPlatform")} value={platform} onChange={(e) => setPlatform(e.target.value as PlatformId)}>
              {PLATFORMS.map((item) => (
                <option key={item.id} value={item.id}>
                  {t(`platform_${item.id}`)}
                </option>
              ))}
            </select>
          </span>
        ) : null}
      </div>
      {sel.size ? (
        <div className="pub-bulk">
          <strong>{t("selectedN", { n: sel.size })}</strong>
          <div className="pub-bulk-actions">
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => setSel(new Set(shown.map((row) => row.job.id)))}
            >
              {t("selectShown")}
            </button>
            <button type="button" className="btn btn-quiet accent" onClick={bulkDownload}>
              <Icon name="download" size={18} />
              {t("download")}
            </button>
            <span className="select">
              <select aria-label={t("platforms")} value={bulkPlatform} onChange={(e) => setBulkPlatform(e.target.value as PlatformId)}>
                {PLATFORMS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {t(`platform_${item.id}`)}
                  </option>
                ))}
              </select>
            </span>
            <button type="button" className="btn btn-quiet" disabled={bulkBusy} onClick={() => void bulkMark()}>
              {t("markUploaded")}
            </button>
            <button type="button" className="btn btn-quiet danger" disabled={bulkBusy} onClick={() => void bulkDelete()}>
              {t("delete")}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setSel(new Set())}>
              {t("clear")}
            </button>
          </div>
        </div>
      ) : null}
      {error ? <p className="notice error" aria-live="polite">{error}</p> : null}
      {bulkError ? <p className="notice error" aria-live="polite">{bulkError}</p> : null}
      <ul className="list">
        {visible.map((row) => (
          <PubRow key={row.job.id} row={row} selected={sel.has(row.job.id)} onToggle={toggleSel} onDone={load} />
        ))}
      </ul>
      {limit < shown.length ? (
        <button type="button" className="btn btn-quiet load-more" onClick={() => setLimit((n) => n + PAGE)}>
          {t("loadMore")}
        </button>
      ) : null}
      {shown.length > PAGE ? (
        <p className="field-hint">{t("showingOf", { shown: Math.min(limit, shown.length), total: shown.length })}</p>
      ) : null}
      {!shown.length ? (
        items.length ? (
          <Empty title={t("noMatches")} />
        ) : (
          <Empty
            title={t("noPublished")}
            hint={t("noPublishedHint")}
            action={
              <Link className="btn btn-primary" to="/">
                {t("goToEditor")}
              </Link>
            }
          />
        )
      ) : null}
    </div>
  );
}

function PubRow({ row, selected, onToggle, onDone }: { row: Row; selected: boolean; onToggle: (id: string) => void; onDone: () => void }) {
  const { t } = useTranslation();
  const caption = useCaption(row.job.config);
  const [expanded, setExpanded] = useState(false);
  const url = row.job.outputUrl ?? "";
  const when = new Date(row.job.finishedAt ?? row.job.createdAt).toLocaleDateString();

  return (
    <li className="pub-row">
      <input type="checkbox" className="pub-check" checked={selected} onChange={() => onToggle(row.job.id)} aria-label={caption.title} />
      <VideoThumb job={row.job} />
      <div className="pub-main">
        <SurahLabel
          config={row.job.config}
          meta={
            <>
              {t(row.job.config.mode)} · {row.job.config.aspectRatio} · {when}
            </>
          }
        />
        <CaptionCopy config={row.job.config} />
        <div className="pub-chips">
          {row.uploads.map((upload) => {
            const label = t(`platform_${upload.platform}`);
            return upload.url ? (
              <a key={upload.platform} className="chip" href={upload.url} target="_blank" rel="noreferrer">
                {label}
                <Icon name="expand" size={12} />
              </a>
            ) : (
              <span key={upload.platform} className="chip">
                {label}
              </span>
            );
          })}
          <button type="button" className="chip chip-add" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {t("platforms")}
          </button>
        </div>
        {expanded ? <UploadTicks jobId={row.job.id} uploads={row.uploads} onChange={onDone} /> : null}
      </div>
      <div className="pub-actions">
        {url ? (
          <a
            className="btn btn-quiet accent"
            href={downloadHref(url, downloadName(caption.title, url))}
            download={downloadName(caption.title, url)}
          >
            <Icon name="download" size={18} />
            <span className="label-wide">{t("download")}</span>
          </a>
        ) : null}
        <ThumbnailDownload job={row.job} />
        {/\.(mp4|webm)$/.test(url) ? (
          <PublishToYouTube
            job={row.job}
            onDone={onDone}
            youtubeUrl={row.uploads.find((u) => u.platform === "youtube" && u.url)?.url ?? undefined}
          />
        ) : null}
      </div>
    </li>
  );
}
