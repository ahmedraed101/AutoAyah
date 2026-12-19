import { StrictMode, lazy, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "@fontsource-variable/readex-pro";
import "./i18n";
import "./styles.css";
import { api } from "./api";
import { FeedbackHost } from "./components/Feedback";
import { Layout } from "./components/Layout";
import { Login } from "./pages/Login";
import { defaultPreset } from "./savedItems";
import { editorStore, hadDraft, hasUnsavedWork, takeSnapshot, useEditor } from "./store";

const Automation = lazy(() => import("./pages/Automation").then((m) => ({ default: m.Automation })));
const Downloads = lazy(() => import("./pages/Downloads").then((m) => ({ default: m.Downloads })));
const Editor = lazy(() => import("./pages/Editor").then((m) => ({ default: m.Editor })));
const Projects = lazy(() => import("./pages/Projects").then((m) => ({ default: m.Projects })));
const Published = lazy(() => import("./pages/Published").then((m) => ({ default: m.Published })));
const Renders = lazy(() => import("./pages/Renders").then((m) => ({ default: m.Renders })));
const Settings = lazy(() => import("./pages/Settings").then((m) => ({ default: m.Settings })));
const Tracker = lazy(() => import("./pages/Tracker").then((m) => ({ default: m.Tracker })));

// After a deploy, an open tab can ask for a chunk that no longer exists; reload once, and not again within 10 seconds.
window.addEventListener("vite:preloadError", (event) => {
  const last = Number(sessionStorage.getItem("preloadReloadAt") ?? 0);
  if (Date.now() - last < 10_000) return;
  sessionStorage.setItem("preloadReloadAt", String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

/** Loads the app config and, for a fresh editor, the default preset. Failures are logged so the app still opens. */
async function loadApp() {
  try {
    const cfg = await api.config();
    editorStore.getState().setAppConfig(cfg);
    if (hadDraft) return;
    const fallback = await defaultPreset(cfg.storageMode).catch((e: Error) => {
      console.error(e);
      return undefined;
    });
    const state = editorStore.getState();
    // The editor may already be in use by the time the presets arrive.
    if (fallback && !state.project && !hasUnsavedWork(takeSnapshot(state))) state.newVideo(fallback.settings);
  } catch (e) {
    console.error(e);
  }
}

function App() {
  const { setTheme, setLang, lang, theme } = useEditor();
  const [ready, setReady] = useState(false);
  const [needLogin, setNeedLogin] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  }, [theme, lang]);

  useEffect(() => {
    void (async () => {
      try {
        const auth = await api.authStatus();
        if (auth.required && !auth.authenticated) {
          setNeedLogin(true);
          setReady(true);
          return;
        }
        await loadApp();
        setReady(true);
      } catch (e) {
        console.error(e);
        setReady(true);
      }
    })();
  }, [setTheme, setLang]);

  if (!ready)
    return (
      <div className="boot" aria-label="Loading">
        <img className="brand-mark" src="/icon.svg" alt="" width={48} height={48} />
      </div>
    );
  if (needLogin) {
    return (
      <Login
        onOk={() => {
          setNeedLogin(false);
          void loadApp();
        }}
      />
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Editor />} />
          <Route path="automation" element={<Automation />} />
          <Route path="tracker" element={<Tracker />} />
          <Route path="projects" element={<Projects />} />
          <Route path="renders" element={<Renders />} />
          <Route path="published" element={<Published />} />
          <Route path="downloads" element={<Downloads />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
    <FeedbackHost />
  </StrictMode>,
);
