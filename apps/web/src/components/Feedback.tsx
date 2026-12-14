import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { create } from "zustand";

type Toast = { id: number; text: string; error: boolean; undo?: () => void | Promise<unknown>; owner?: unknown };
type Ask = { id: number; title: string; text?: string; action: string; resolve: (ok: boolean) => void };

const useFeedback = create<{ toasts: Toast[]; ask?: Ask }>(() => ({ toasts: [] }));
let nextId = 0;
const isApple = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Opens a native dialog on mount and closes it on unmount; `showModal` gives focus trapping and Escape. */
export function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return ref;
}

/** A new toast drops the plain ones; toasts with Undo or an error stay. Undo toasts have their own limit, so messages never push one out. */
export function showToast(
  text: string,
  options: { undo?: () => void | Promise<unknown>; error?: boolean; owner?: unknown } = {},
) {
  const toast: Toast = { id: ++nextId, text, error: options.error ?? false, undo: options.undo, owner: options.owner };
  useFeedback.setState((s) => {
    const all = [...s.toasts.filter((t) => t.undo !== undefined || t.error), toast];
    const keep = new Set([...all.filter((t) => t.undo).slice(-3), ...all.filter((t) => !t.undo).slice(-2)]);
    return { toasts: all.filter((t) => keep.has(t)) };
  });
}

/** For toasts whose Undo stops making sense, e.g. after another series is selected. */
export function dismissToasts(owner: unknown) {
  useFeedback.setState((s) => ({ toasts: s.toasts.filter((t) => t.owner === undefined || t.owner !== owner) }));
}

/** A second call resolves the first one with `false`. */
export function askConfirm(options: { title: string; text?: string; action: string }): Promise<boolean> {
  return new Promise((resolve) => {
    useFeedback.getState().ask?.resolve(false);
    useFeedback.setState({ ask: { ...options, id: ++nextId, resolve } });
  });
}

function hideToast(id: number) {
  useFeedback.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

function settleAsk(ask: Ask, ok: boolean) {
  useFeedback.setState((s) => (s.ask?.id === ask.id ? { ask: undefined } : {}));
  ask.resolve(ok);
}

function ToastView({ toast, newest }: { toast: Toast; newest: boolean }) {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const hasUndo = toast.undo !== undefined;

  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(() => hideToast(toast.id), hasUndo ? 8000 : 4000);
    return () => window.clearTimeout(timer);
  }, [paused, hasUndo, toast.id]);

  async function undo(run: () => void | Promise<unknown>) {
    hideToast(toast.id);
    try {
      await run();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), { error: true });
    }
  }

  return (
    <div
      className={toast.error ? "toast is-error" : "toast"}
      role={toast.error ? "alert" : undefined}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <span>{toast.text}</span>
      {toast.undo ? (
        <button
          type="button"
          className="btn btn-quiet"
          data-newest-undo={newest ? "" : undefined}
          aria-keyshortcuts={newest ? "Alt+U" : undefined}
          onClick={() => void undo(toast.undo!)}
        >
          {t("undo")}
          {newest ? (
            <kbd className="toast-key" aria-hidden="true">
              {isApple ? "⌥U" : "Alt+U"}
            </kbd>
          ) : null}
        </button>
      ) : null}
    </div>
  );
}

function ConfirmDialog({ ask }: { ask: Ask }) {
  const { t } = useTranslation();
  const ref = useModal();
  const titleId = useId();
  const answer = (ok: boolean) => settleAsk(ask, ok);

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        answer(false);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) answer(false);
      }}
    >
      <div className="modal-body">
        <h2 id={titleId} className="modal-title">
          {ask.title}
        </h2>
        {ask.text ? <p className="field-hint">{ask.text}</p> : null}
        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={() => answer(false)}>
            {t("cancel")}
          </button>
          <button type="button" className="btn btn-quiet danger" onClick={() => answer(true)}>
            {ask.action}
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function FeedbackHost() {
  const toasts = useFeedback((s) => s.toasts);
  const ask = useFeedback((s) => s.ask);
  const newestUndo = [...toasts].reverse().find((t) => t.undo !== undefined)?.id;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== "KeyU") return;
      if (document.querySelector("dialog[open]")) return;
      const button = document.querySelector<HTMLButtonElement>("[data-newest-undo]");
      if (!button) return;
      e.preventDefault();
      button.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <div className="toast-region" role="status">
        {toasts.map((toast) => (
          <ToastView key={toast.id} toast={toast} newest={toast.id === newestUndo} />
        ))}
      </div>
      {ask ? <ConfirmDialog key={ask.id} ask={ask} /> : null}
    </>
  );
}
