import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useModal } from "./Feedback";

type NameDialogProps = {
  title: string;
  label: string;
  initial?: string;
  action: string;
  checkbox?: string;
  onSubmit: (name: string, checked: boolean) => Promise<unknown>;
  onClose: () => void;
};

export function NameDialog({ title, label, initial = "", action, checkbox, onSubmit, onClose }: NameDialogProps) {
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

  useEffect(() => {
    inputRef.current?.select();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (!trimmed || busy) return;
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
        onClose();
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
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={!trimmed || busy}>
            {action}
          </button>
        </div>
      </form>
    </dialog>
  );
}
