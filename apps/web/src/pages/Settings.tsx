import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { api, type StorageInfo } from "../api";
import { browserStore } from "../browserStore";
import { askConfirm } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { callbackUrl, parseGoogleClient } from "../googleClient";
import { useEditor } from "../store";

const EMPTY = {
  pexels: "",
  unsplash: "",
  pixabay: "",
  freesound: "",
  qfClientId: "",
  qfClientSecret: "",
  googleClientId: "",
  googleClientSecret: "",
};
type KeyName = keyof typeof EMPTY;

function KeyLink({ href, text }: { href: string; text: string }) {
  return (
    <>
      {text}{" "}
      <a href={href} target="_blank" rel="noreferrer" dir="ltr">
        {new URL(href).hostname.replace(/^www\./, "")}
      </a>
    </>
  );
}

const fmtBytes = (n: number) =>
  n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

/** One bulk-cleanup row: what is stored on the left, a two-step delete on the right. */
function StorageRow({
  label,
  count,
  value,
  action,
  hint,
  onConfirm,
  onDone,
}: {
  label: string;
  count: number;
  value: string;
  action?: string;
  hint?: ReactNode;
  onConfirm: () => Promise<{ removed: number }>;
  onDone: (removed: number) => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async () => {
    if (!(await askConfirm({ title: t("confirmDelete", { name: `${label} (${value})` }), text: t("cannotUndo"), action: action ?? t("deleteAll") }))) return;
    setBusy(true);
    setError(undefined);
    try {
      const { removed } = await onConfirm();
      onDone(removed);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="key-row">
      <label className="field">
        <span className="field-label">
          {label} <span className="pill">{value}</span>
        </span>
        {hint ? <span className="field-hint">{hint}</span> : null}
      </label>
      <button type="button" className="btn btn-quiet danger" disabled={count === 0 || busy} onClick={() => void run()}>
        {action ?? t("deleteAll")}
      </button>
      {error ? <p className="notice error">{error}</p> : null}
    </div>
  );
}

export function Settings() {
  const { t, i18n } = useTranslation();
  const { appConfig, setAppConfig } = useEditor();
  const browser = appConfig?.storageMode === "browser";
  /** When Google ends the connected sign-in, if it said so. */
  const expiresOn = appConfig?.youtubeConnected ? appConfig.youtubeExpiresAt : undefined;
  const [keys, setKeys] = useState(EMPTY);
  const [savedKeys, setSavedKeys] = useState<Partial<Record<KeyName, boolean>>>({});
  const [status, setStatus] = useState<string>();
  const [qfMsg, setQfMsg] = useState<string>();
  const [ytMsg, setYtMsg] = useState<string>();
  const [storage, setStorage] = useState<StorageInfo>();
  const [storageMsg, setStorageMsg] = useState<string>();

  const loadStatus = async () => {
    if (browser) {
      const k = await browserStore.getKeys();
      setKeys((s) => ({ ...s, ...k }));
    } else {
      const s = await api.keysStatus();
      setSavedKeys(Object.fromEntries(Object.entries(s).filter(([, v]) => typeof v === "boolean")) as Record<KeyName, boolean>);
    }
  };

  useEffect(() => {
    if (appConfig) void loadStatus().catch((e: Error) => setStatus(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appConfig?.storageMode]);

  // The Google sign-in lands back on /settings with its outcome in the query.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("youtube");
    if (outcome === "connected") setStatus(t("connected"));
    const message = params.get("message");
    if (outcome === "error" && message) setYtMsg(message);
    if (outcome) window.history.replaceState({}, "", "/settings");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Counts for the bulk-cleanup section, re-read after each action.
  useEffect(() => {
    if (appConfig) void api.storage().then(setStorage, (e: Error) => setStorageMsg(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appConfig?.storageMode, appConfig?.showDownloads]);

  const afterClear = async (removed: number) => {
    setStorageMsg(t("cleared", { n: removed }));
    setStorage(await api.storage().catch(() => storage));
  };

  const save = async () => {
    if (browser) await browserStore.setKeys(keys);
    else {
      // Blank fields keep the stored value; the server never returns secrets.
      await api.saveKeys(Object.fromEntries(Object.entries(keys).filter(([, v]) => v.trim())));
      setKeys(EMPTY);
      await loadStatus();
    }
    setAppConfig(await api.config());
    setStatus(t("saved"));
  };

  const clearKey = async (k: KeyName) => {
    if (browser) setKeys({ ...keys, [k]: "" });
    else {
      await api.saveKeys({ [k]: null });
      await loadStatus();
      setAppConfig(await api.config());
    }
  };

  const testQf = async () => {
    const r = await api.testQf({ qfClientId: keys.qfClientId || undefined, qfClientSecret: keys.qfClientSecret || undefined });
    setQfMsg(r.message);
  };

  const disconnectYouTube = async () => {
    await api.youtubeDisconnect();
    setAppConfig(await api.config());
    setYtMsg(undefined);
  };

  /** Saves the Client ID and secret from Google's downloaded file, without showing them. */
  const onGoogleFile = async (file: File) => {
    try {
      const parsed = parseGoogleClient(await file.text());
      if (!parsed) {
        setYtMsg(t("googleFileInvalid"));
        return;
      }
      await api.saveKeys({ googleClientId: parsed.clientId, googleClientSecret: parsed.clientSecret });
      setKeys((s) => ({ ...s, googleClientId: "", googleClientSecret: "" }));
      await loadStatus();
      const config = await api.config();
      setAppConfig(config);
      setStatus(t("googleFileSaved"));
      const redirect = callbackUrl(config.publicUrl);
      setYtMsg(parsed.redirectUris.includes(redirect) ? undefined : t("googleRedirectMissing", { url: redirect }));
    } catch (e) {
      setYtMsg((e as Error).message);
    }
  };

  const field = (k: KeyName, label: string, secret = true, hint?: ReactNode) => (
    <div key={k} className="key-row">
      <label className="field">
        <span className="field-label">
          {label}
          {savedKeys[k] ? <span className="pill">{t("keySaved")}</span> : null}
        </span>
        {hint ? <span className="field-hint">{hint}</span> : null}
        <input
          type={secret ? "password" : "text"}
          value={keys[k]}
          autoComplete="off"
          spellCheck={false}
          dir="ltr"
          onChange={(e) => setKeys({ ...keys, [k]: e.target.value })}
          placeholder={savedKeys[k] ? "••••••••" : ""}
        />
      </label>
      {savedKeys[k] ? (
        <button type="button" className="btn btn-quiet danger" onClick={() => void clearKey(k)}>
          {t("delete")}
        </button>
      ) : null}
    </div>
  );

  return (
    <div className="page">
      <header className="page-head">
        <h1>{t("settings")}</h1>
      </header>

      <section className="section">
        <h2>{t("apiKeys")}</h2>
        <p className="page-intro">{browser ? t("keysBrowser") : t("keysServer")}</p>
        <div className="fields">
          {field("pexels", `Pexels ${t("apiKey")}`, true, <KeyLink href="https://www.pexels.com/api/" text={t("pexelsHint")} />)}
          {field(
            "unsplash",
            "Unsplash Access Key",
            true,
            <KeyLink href="https://unsplash.com/oauth/applications" text={t("unsplashHint")} />,
          )}
          {field("pixabay", `Pixabay ${t("apiKey")}`, true, <KeyLink href="https://pixabay.com/api/docs/" text={t("pixabayHint")} />)}
          {field("freesound", "Freesound")}
        </div>
      </section>

      <section className="section">
        <h2>
          {t("qfConnect")}
          {appConfig?.qfConnected ? <span className="pill ok">{t("connected")}</span> : null}
        </h2>
        <p className="page-intro">{t("qfIntro")}</p>
        <div className="fields">
          {field("qfClientId", "Client ID", false)}
          {field("qfClientSecret", "Client Secret")}
        </div>
        <div className="btn-row">
          <button type="button" className="btn btn-quiet" onClick={() => void testQf().catch((e: Error) => setQfMsg(e.message))}>
            {t("testConnection")}
          </button>
        </div>
        {qfMsg ? <p className="notice">{qfMsg}</p> : null}
      </section>

      <section className="section">
        <h2>
          {t("youtube")}
          {appConfig?.youtubeConnected ? <span className="pill ok">{t("connected")}</span> : null}
          {appConfig?.youtubeExpired ? <span className="pill">{t("youtubeExpiredPill")}</span> : null}
        </h2>
        <p className="page-intro">
          {appConfig?.youtubeChannel ? t("connectedAs", { channel: appConfig.youtubeChannel }) : t("youtubeIntro")}
        </p>
        {browser ? (
          <p className="page-intro">{t("youtubeNeedsServer")}</p>
        ) : (
          <>
            {appConfig?.youtubeExpired ? <p className="notice error">{t("youtubeExpired")}</p> : null}
            {expiresOn ? (
              <p className="notice">
                {t("youtubeExpiresOn", { date: new Date(expiresOn).toLocaleDateString(i18n.language.startsWith("ar") ? "ar-EG" : "en") })}
              </p>
            ) : null}
            {appConfig?.youtubeExpired || expiresOn ? <p className="field-hint">{t("youtubeKeepSignedIn")}</p> : null}
            <p className="field-hint">{t("googleFileHint")}</p>
            <label className="btn btn-quiet">
              <Icon name="upload" size={18} />
              {t("uploadGoogleFile")}
              <input
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void onGoogleFile(f);
                }}
              />
            </label>
            <div className="fields">
              {field("googleClientId", "Client ID", false, <KeyLink href="https://console.cloud.google.com/apis/credentials" text={t("googleConsoleHint")} />)}
              {field("googleClientSecret", "Client Secret")}
            </div>
            <p className="field-hint" dir="ltr">
              {t("redirectUri")}: {callbackUrl(appConfig?.publicUrl ?? "")}
            </p>
            <div className="btn-row">
              {appConfig?.youtubeConnected || appConfig?.youtubeExpired ? (
                <>
                  <button
                    type="button"
                    className={`btn ${appConfig?.youtubeExpired ? "btn-primary" : "btn-quiet"}`}
                    disabled={!savedKeys.googleClientId || !savedKeys.googleClientSecret}
                    onClick={() => (window.location.href = "/api/youtube/connect")}
                  >
                    {t("youtubeReconnect")}
                  </button>
                  <button type="button" className="btn btn-quiet danger" onClick={() => void disconnectYouTube().catch((e: Error) => setYtMsg(e.message))}>
                    {t("disconnect")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-quiet"
                  disabled={!savedKeys.googleClientId || !savedKeys.googleClientSecret}
                  onClick={() => (window.location.href = "/api/youtube/connect")}
                >
                  {t("youtubeConnect")}
                </button>
              )}
            </div>
            <p className="field-hint">{t("youtubeChannelHint")}</p>
            <p className="field-hint">
              <a
                href="https://console.cloud.google.com/apis/api/youtube.googleapis.com/quotas"
                target="_blank"
                rel="noreferrer"
                dir="ltr"
              >
                {t("openCloudQuota")}
              </a>
            </p>
            {ytMsg ? <p className="notice error">{ytMsg}</p> : null}
          </>
        )}
      </section>

      <section className="section">
        <h2>{t("storage")}</h2>
        <p className="page-intro">{t("storageIntro")}</p>
        {storage ? (
          <div className="fields">
            {!browser ? (
              <StorageRow
                label={t("finishedRenders")}
                count={storage.renders}
                value={`${storage.renders} · ${fmtBytes(storage.renderBytes)}`}
                onConfirm={api.clearRenders}
                onDone={(n) => void afterClear(n)}
              />
            ) : null}
            {!browser ? (
              <StorageRow
                label={t("savedProjects")}
                count={storage.projects}
                value={String(storage.projects)}
                onConfirm={api.clearProjects}
                onDone={(n) => void afterClear(n)}
              />
            ) : null}
            {!browser ? (
              <StorageRow
                label={t("savedPresets")}
                count={storage.presets}
                value={String(storage.presets)}
                onConfirm={api.clearPresets}
                onDone={(n) => void afterClear(n)}
              />
            ) : null}
            {!browser ? (
              <StorageRow
                label={t("series")}
                count={storage.series}
                value={String(storage.series)}
                onConfirm={api.clearSeries}
                onDone={(n) => void afterClear(n)}
              />
            ) : null}
            {appConfig?.showDownloads ? (
              <StorageRow
                label={t("downloadedContent")}
                count={storage.cacheEntries}
                value={fmtBytes(storage.cacheBytes)}
                action={t("clear")}
                hint={t("storageImportsHint")}
                onConfirm={api.clearLibrary}
                onDone={(n) => void afterClear(n)}
              />
            ) : null}
          </div>
        ) : null}
        {storageMsg ? <p className="notice">{storageMsg}</p> : null}
      </section>

      <div className="save-bar">
        {status ? <span className="field-hint">{status}</span> : <span />}
        <button type="button" className="btn btn-primary" onClick={() => void save().catch((e: Error) => setStatus(e.message))}>
          {t("save")}
        </button>
      </div>
    </div>
  );
}
