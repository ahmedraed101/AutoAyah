import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { Job, JobStatus } from "@autoayah/core";
import { api } from "../api";
import { downloadName, useCaption, videoCaption } from "../caption";
import { useCatalog } from "../catalog";
import { CaptionCopy } from "../components/Caption";
import { ConfigSummary, useDifferences } from "../components/ConfigSummary";
import { Icon } from "../components/Icon";
import { PublishToYouTube } from "../components/PublishToYouTube";
import { Empty, SurahLabel } from "../components/SurahLabel";
import { VideoThumb } from "../components/VideoThumb";
import { isActive } from "../jobs";
import { matchesQuery, useSearchTexts } from "../search";
import { useSurahs } from "../surahs";

/** Finished rows mount a few at a time. */
const PAGE = 24;
/** The most the server returns in one listing. Reaching it means older renders exist past this page. */
const ALL = 5000;

/** What the history can be narrowed to; renders still queued or running sit in their own group above. */
const HISTORY_FILTERS = ["done", "failed", "cancelled"] as const;
type HistoryFilter = "all" | (typeof HISTORY_FILTERS)[number];
type Sort = "new" | "old";

const byOldestFirst = (a: Job, b: Job) => Date.parse(a.finishedAt ?? a.createdAt) - Date.parse(b.finishedAt ?? b.createdAt);
const retryable = (job: Job) => job.status === "failed" || job.status === "cancelled";

export function Renders() {
  const { t, i18n } = useTranslation();
  const surahs = useSurahs();
  const catalog = useCatalog();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [seriesNames, setSeriesNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [truncated, setTruncated] = useState(false);
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [sort, setSort] = useState<Sort>("new");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [armDelete, setArmDelete] = useState(false);
  const latest = useRef(jobs);
  useEffect(() => {
    latest.current = jobs;
  }, [jobs]);

  const load = useCallback(
    () =>
      api
        .jobs({ limit: ALL })
        .then((list) => {
          setJobs(list);
          setTruncated(list.length >= ALL);
          setError(undefined);
        })
        .catch((e: Error) => setError(e.message)),
    [],
  );

  useEffect(() => {
    void load();
    // Coming back to the tab: another page may have queued, retried or removed renders meanwhile.
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  useEffect(() => {
    void api
      .series()
      .then((list) => setSeriesNames(Object.fromEntries(list.map((s) => [s.id, s.name]))))
      .catch(() => undefined);
  }, []);

  const active = useMemo(
    () =>
      jobs
        .filter(isActive)
        .sort((a, b) => Number(a.status !== "rendering") - Number(b.status !== "rendering") || (a.queuePosition ?? 0) - (b.queuePosition ?? 0)),
    [jobs],
  );
  const activeManual = active.filter((job) => !job.seriesId);
  const activeSeries = useMemo(() => {
    const groups = new Map<string, Job[]>();
    for (const job of active) if (job.seriesId) groups.set(job.seriesId, [...(groups.get(job.seriesId) ?? []), job]);
    return [...groups.entries()];
  }, [active]);

  useEffect(() => {
    // Follow running renders with a request that carries only the active jobs, however long the history is.
    // With nothing running, a slow look is enough to notice work started elsewhere.
    const id = setInterval(() => {
      void api
        .jobs({ status: "active" })
        .then((polled) => {
          const before = latest.current;
          // A render that finished is missing from the answer, and an unknown id is new work. Both change
          // more than progress, so the whole list is read again.
          const finished = before.some((job) => isActive(job) && !polled.some((p) => p.id === job.id));
          const added = polled.some((job) => !before.some((b) => b.id === job.id));
          if (finished || added) return load();
          const fresh = new Map(polled.map((job) => [job.id, job]));
          setJobs((prev) => prev.map((job) => fresh.get(job.id) ?? job));
        })
        .catch(() => undefined);
    }, active.length ? 3000 : 15000);
    return () => clearInterval(id);
  }, [active.length, load]);

  const history = useMemo(() => jobs.filter((job) => !isActive(job)), [jobs]);
  const searchText = useSearchTexts(query, history);
  const failedCount = jobs.filter((job) => job.status === "failed").length;

  const shown = useMemo(
    () =>
      history
        .filter((job) => (filter === "all" || job.status === filter) && (!searchText || matchesQuery(query, searchText.get(job.id) ?? "")))
        .sort((a, b) => (sort === "new" ? byOldestFirst(b, a) : byOldestFirst(a, b))),
    [history, filter, searchText, query, sort],
  );
  const visible = shown.slice(0, limit);
  const differences = useDifferences(visible.map((job) => job.config));

  const toggleSel = (id: string) =>
    setSel((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  /** A selection belongs to the rows in view, so changing the view starts it over. */
  const resetView = () => {
    setLimit(PAGE);
    setSel(new Set());
    setArmDelete(false);
  };

  const act = (action: Promise<unknown>) => void action.then(load).catch((e: Error) => setError(e.message));

  const selected = shown.filter((job) => sel.has(job.id));
  const bulk = async (action: (job: Job) => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      for (const job of selected) await action(job);
      setSel(new Set());
      setArmDelete(false);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const bulkDownload = () => {
    for (const job of selected) {
      if (!job.outputUrl) continue;
      const title = videoCaption(job.config, surahs, catalog, i18n.language).title;
      const a = document.createElement("a");
      a.href = job.outputUrl;
      a.download = downloadName(title, job.outputUrl);
      document.body.append(a);
      a.click();
      a.remove();
    }
  };

  const summary = [
    t("rendersCount", { n: jobs.length }),
    active.length ? t("rendersActiveCount", { n: active.length }) : null,
    failedCount ? t("rendersFailedCount", { n: failedCount }) : null,
  ].filter(Boolean);

  return (
    <div className="page wide">
      <header className="page-head">
        <h1>{t("renders")}</h1>
      </header>
      {summary.length ? <p className="usage">{summary.join(" · ")}</p> : null}
      {error ? (
        <p className="notice error" aria-live="polite">
          {error}
        </p>
      ) : null}

      {activeManual.length ? (
        <section className="pub-section">
          <h2>{t("yourRenders")}</h2>
          <ul className="list">
            {activeManual.map((job) => (
              <ActiveRow key={job.id} job={job} onCancel={() => act(api.cancelJob(job.id))} />
            ))}
          </ul>
        </section>
      ) : null}
      {activeSeries.map(([seriesId, seriesJobs]) => (
        <section className="pub-section" key={seriesId}>
          <h2>{seriesNames[seriesId] ?? t("automation")}</h2>
          <ul className="list">
            {seriesJobs.map((job) => (
              <ActiveRow key={job.id} job={job} onCancel={() => act(api.cancelJob(job.id))} />
            ))}
          </ul>
        </section>
      ))}

      {history.length ? (
        <>
          <div className="pub-tools">
            <label className="search">
              <Icon name="search" size={18} />
              <input
                value={query}
                placeholder={t("searchVideos")}
                aria-label={t("searchVideos")}
                onChange={(e) => {
                  setQuery(e.target.value);
                  resetView();
                }}
              />
            </label>
            <span className="select">
              <select
                aria-label={t("statusFilter")}
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value as HistoryFilter);
                  resetView();
                }}
              >
                <option value="all">{t("filterAll")}</option>
                {HISTORY_FILTERS.map((status) => (
                  <option key={status} value={status}>
                    {t(`status_${status}`)}
                  </option>
                ))}
              </select>
            </span>
            <span className="select">
              <select
                aria-label={t("sortLabel")}
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value as Sort);
                  resetView();
                }}
              >
                <option value="new">{t("sortNewest")}</option>
                <option value="old">{t("sortOldest")}</option>
              </select>
            </span>
          </div>

          {sel.size ? (
            <div className="pub-bulk">
              <strong>{t("selectedN", { n: sel.size })}</strong>
              <div className="pub-bulk-actions">
                <button type="button" className="btn btn-quiet" onClick={() => setSel(new Set(shown.map((job) => job.id)))}>
                  {t("selectShown")}
                </button>
                {selected.some((job) => job.outputUrl) ? (
                  <button type="button" className="btn btn-quiet accent" onClick={bulkDownload}>
                    <Icon name="download" size={18} />
                    {t("download")}
                  </button>
                ) : null}
                {selected.some(retryable) ? (
                  <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void bulk((job) => api.retryJob(job.id))}>
                    <Icon name="retry" size={18} />
                    {t("retry")}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`btn btn-quiet${armDelete ? " danger is-armed" : ""}`}
                  disabled={busy}
                  onClick={() => (armDelete ? void bulk((job) => api.deleteJob(job.id)) : setArmDelete(true))}
                >
                  {armDelete ? t("confirmDeleteCount", { n: sel.size }) : t("delete")}
                </button>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => {
                    setSel(new Set());
                    setArmDelete(false);
                  }}
                >
                  {t("clear")}
                </button>
              </div>
            </div>
          ) : null}

          <ul className="list">
            {visible.map((job) => (
              <RenderRow
                key={job.id}
                job={job}
                selected={sel.has(job.id)}
                differs={differences(job.config)}
                onToggle={toggleSel}
                onAction={act}
              />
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
          {truncated ? <p className="field-hint">{t("rendersTruncated", { n: ALL })}</p> : null}
          {!shown.length ? <Empty title={t("noMatches")} /> : null}
        </>
      ) : null}

      {!jobs.length ? (
        <Empty
          title={t("noRenders")}
          hint={t("noRendersHint")}
          action={
            <Link className="btn btn-primary" to="/">
              {t("goToEditor")}
            </Link>
          }
        />
      ) : null}
    </div>
  );
}

/** A render that is queued or running: always above the history, never filtered out, never selected in bulk. */
function ActiveRow({ job, onCancel }: { job: Job; onCancel: () => void }) {
  const { t } = useTranslation();
  const percent = Math.round(job.progress * 100);
  const running = job.status === "rendering";
  return (
    <li className="pub-row pub-row-active">
      <div className="pub-main">
        <SurahLabel
          config={job.config}
          meta={
            <span className={`status s-${job.status}`}>
              {running ? `${t("status_rendering")} ${percent}%` : t("queued", { pos: job.queuePosition ?? 1 })}
            </span>
          }
        />
        <span className="progress" aria-hidden="true">
          <span style={{ width: `${running ? percent : 0}%` }} />
        </span>
        <ConfigSummary config={job.config} />
      </div>
      <div className="pub-actions">
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          {t("cancel")}
        </button>
      </div>
    </li>
  );
}

function RenderRow({
  job,
  selected,
  differs,
  onToggle,
  onAction,
}: {
  job: Job;
  selected: boolean;
  differs: Set<string>;
  onToggle: (id: string) => void;
  onAction: (action: Promise<unknown>) => void;
}) {
  const { t } = useTranslation();
  const caption = useCaption(job.config);
  /** Deleting also removes the files, so the button asks first and holds the question for a few seconds. */
  const [armed, setArmed] = useState(false);
  const disarm = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(disarm.current), []);

  const askDelete = () => {
    clearTimeout(disarm.current);
    if (armed) {
      setArmed(false);
      onAction(api.deleteJob(job.id));
      return;
    }
    setArmed(true);
    disarm.current = setTimeout(() => setArmed(false), 4000);
  };

  const url = job.outputUrl ?? "";
  return (
    <li className="pub-row">
      <input type="checkbox" className="pub-check" checked={selected} onChange={() => onToggle(job.id)} aria-label={caption.title} />
      <VideoThumb job={job} />
      <div className="pub-main">
        <SurahLabel
          config={job.config}
          meta={
            <>
              <span className={`status s-${job.status}`}>{t(`status_${job.status}`)}</span> · {new Date(job.createdAt).toLocaleString()}
            </>
          }
        />
        <ConfigSummary config={job.config} differs={differs} />
        {job.error ? <p className="notice error">{job.error}</p> : null}
        <CaptionCopy config={job.config} />
      </div>
      <div className="pub-actions">
        {url ? (
          <a className="btn btn-quiet accent" href={url} download={downloadName(caption.title, url)}>
            <Icon name="download" size={18} />
            <span className="label-wide">{t("download")}</span>
          </a>
        ) : null}
        {job.status === "done" && /\.(mp4|webm)$/i.test(url) ? <PublishToYouTube job={job} /> : null}
        {retryable(job) ? (
          <button type="button" className="btn btn-quiet" aria-label={t("retry")} onClick={() => onAction(api.retryJob(job.id))}>
            <Icon name="retry" size={18} />
            <span className="label-wide">{t("retry")}</span>
          </button>
        ) : null}
        <button
          type="button"
          className={`btn btn-quiet danger${armed ? " is-armed" : ""}`}
          aria-label={armed ? t("confirmDeleteOne") : t("delete")}
          onBlur={() => setArmed(false)}
          onClick={askDelete}
        >
          <Icon name="trash" size={18} />
          <span className={armed ? undefined : "label-wide"}>{armed ? t("confirmDeleteOne") : t("delete")}</span>
        </button>
      </div>
    </li>
  );
}
