import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { browserStore } from "../browserStore";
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

export function Settings() {
  const { t } = useTranslation();
  const { appConfig, setAppConfig } = useEditor();
  const browser = appConfig?.storageMode === "browser";
  const [keys, setKeys] = useState(EMPTY);
  const [savedKeys, setSavedKeys] = useState<Partial<Record<KeyName, boolean>>>({});
  const [status, setStatus] = useState<string>();
  const [qfMsg, setQfMsg] = useState<string>();
  const [ytMsg, setYtMsg] = useState<string>();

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
        </h2>
        <p className="page-intro">
          {appConfig?.youtubeChannel ? t("connectedAs", { channel: appConfig.youtubeChannel }) : t("youtubeIntro")}
        </p>
        {browser ? (
          <p className="page-intro">{t("youtubeNeedsServer")}</p>
        ) : (
          <>
            <div className="fields">
              {field("googleClientId", "Client ID", false, <KeyLink href="https://console.cloud.google.com/apis/credentials" text={t("googleConsoleHint")} />)}
              {field("googleClientSecret", "Client Secret")}
            </div>
            <p className="field-hint" dir="ltr">
              {t("redirectUri")}: {appConfig?.publicUrl}/api/youtube/callback
            </p>
            <div className="btn-row">
              {appConfig?.youtubeConnected ? (
                <button type="button" className="btn btn-quiet danger" onClick={() => void disconnectYouTube().catch((e: Error) => setYtMsg(e.message))}>
                  {t("disconnect")}
                </button>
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
            {ytMsg ? <p className="notice error">{ytMsg}</p> : null}
          </>
        )}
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
