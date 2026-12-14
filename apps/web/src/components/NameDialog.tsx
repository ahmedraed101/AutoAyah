import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useModal } from "./Feedback";

type NameDialogProps = {
  title: string;
  label: string;
  initial?: string;
  action: string;
  checkbox?: string;
  /** Lets the name be left empty; `onSubmit` then gets "". */
  allowEmpty?: boolean;
  onSubmit: (name: string, checked: boolean) => Promise<unknown>;
  onClose: () => void;
};

export function NameDialog({ title, label, initial = "", action, checkbox, allowEmpty, onSubmit, onClose }: NameDialogProps) {
  const { t } = useTranslation();
  const ref = useModal();
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const inputId = useId();
  const [name, setName] = useState(initial);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const trimmed = name.trim();
  const blocked = !allowEmpty && !trimmed;

  useEffect(() => {
    inputRef.current?.select();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (blocked || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(trimmed, checked);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
      return;
    }
    onClose();
  }

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClose={(e) => {
        // StrictMode closes and reopens the dialog on mount.
        if (e.currentTarget.open) return;
        if (busy) e.currentTarget.showModal();
        else onClose();
      }}
    >
      <form className="modal-body" onSubmit={(e) => void submit(e)}>
        <h2 id={titleId} className="modal-title">
          {title}
        </h2>
        <div className="field">
          <label className="field-label" htmlFor={inputId}>
            {label}
          </label>
          <input
            id={inputId}
            ref={inputRef}
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {checkbox ? (
          <label className="check-row">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            <span>{checkbox}</span>
          </label>
        ) : null}
        {error ? <p className="notice error">{error}</p> : null}
        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={blocked || busy}>
            {action}
          </button>
        </div>
      </form>
    </dialog>
  );
}
