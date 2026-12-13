import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "@fontsource-variable/readex-pro";
import "./i18n";
import "./styles.css";
import { api } from "./api";
import { FeedbackHost } from "./components/Feedback";
import { Layout } from "./components/Layout";
import { Automation } from "./pages/Automation";
import { Downloads } from "./pages/Downloads";
import { Editor } from "./pages/Editor";
import { Login } from "./pages/Login";
import { Projects } from "./pages/Projects";
import { Published } from "./pages/Published";
import { Renders } from "./pages/Renders";
import { Settings } from "./pages/Settings";
import { Tracker } from "./pages/Tracker";
import { savedItems } from "./savedItems";
import { editorStore, hadDraft, useEditor } from "./store";

/** Loads the app config and, for a fresh editor, the default preset. Failures are logged so the app still opens. */
async function loadApp() {
  try {
    const cfg = await api.config();
    editorStore.getState().setAppConfig(cfg);
    if (hadDraft) return;
    const presets = await savedItems(cfg.storageMode)
      .listPresets()
      .catch((e: Error) => {
        console.error(e);
        return [];
      });
    const fallback = presets.find((p) => p.isDefault);
    const { missing, newVideo } = editorStore.getState();
    // The editor may already be in use by the time the presets arrive.
    if (fallback && missing.surah && missing.reciter) newVideo(fallback.settings);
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
