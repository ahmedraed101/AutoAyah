import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { foldText } from "../search";
import { Icon } from "./Icon";

export type SearchOption = { value: string; label: string; group?: string; keywords?: string };

type Group = { group?: string; items: SearchOption[] };

/** Options whose label or keywords contain every word of the query, grouped in order of first appearance. */
function groupsFor(options: SearchOption[], query: string): Group[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  const groups = new Map<string, SearchOption[]>();
  for (const o of options) {
    const hay = foldText(`${o.label} ${o.keywords ?? ""}`);
    const tokens = hay.split(/[^\p{L}\p{N}]+/u);
    const hit = words.every((w) => (/^\d+$/.test(w) ? tokens.includes(w) : hay.includes(w)));
    if (!hit) continue;
    const key = o.group ?? "";
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  return [...groups].map(([group, items]) => ({ group: group || undefined, items }));
}

/**
 * A select with a search box for long lists. The panel opens in the page flow under the trigger,
 * so it scrolls and wraps with the form and works in RTL.
 */
export function SearchSelect({
  label,
  value,
  options,
  placeholder,
  hint,
  onChange,
}: {
  label: ReactNode;
  value: string;
  options: SearchOption[];
  placeholder: string;
  hint?: ReactNode;
  onChange: (v: string) => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const labelId = `${uid}-label`;
  const valueId = `${uid}-value`;
  const listId = `${uid}-list`;
  const optionId = (i: number) => `${uid}-o${i}`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const groups = useMemo(() => groupsFor(options, query), [options, query]);
  const flat = groups.flatMap((g) => g.items);
  const current = Math.min(active, Math.max(0, flat.length - 1));
  const selected = options.find((o) => o.value === value);

  // Scrolls the list only, so moving through options never shifts the page.
  const revealOption = (i: number) => {
    const list = listRef.current;
    const el = document.getElementById(optionId(i));
    if (!list || !el) return;
    if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight;
    }
  };

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    revealOption(current);
    panelRef.current?.scrollIntoView({ block: "nearest" });
    // Only on open: later movement reveals the option in its handler, so hover never scrolls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const openPanel = () => {
    setQuery("");
    setActive(Math.max(0, flat.findIndex((o) => o.value === value)));
    setOpen(true);
  };

  const close = (refocus = false) => {
    setOpen(false);
    setQuery("");
    if (refocus) triggerRef.current?.focus();
  };

  const choose = (o: SearchOption) => {
    onChange(o.value);
    close(true);
  };

  const move = (delta: number) => {
    if (!flat.length) return;
    const next = Math.min(flat.length - 1, Math.max(0, current + delta));
    setActive(next);
    revealOption(next);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const o = flat[current];
      if (o) choose(o);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    }
  };

  let index = 0;

  return (
    <div
      className="field"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) close();
      }}
    >
      <span className="field-label" id={labelId}>
        {label}
      </span>
      <button
        ref={triggerRef}
        type="button"
        className="search-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-labelledby={`${labelId} ${valueId}`}
        onMouseDown={(e) => open && e.preventDefault()}
        onClick={() => (open ? close(true) : openPanel())}
      >
        <span id={valueId} className={`search-trigger-value${selected || value ? "" : " is-placeholder"}`}>
          {selected?.label ?? (value || placeholder)}
        </span>
      </button>
      {open ? (
        <div
          ref={panelRef}
          className="search-panel"
          onMouseDown={(e) => {
            // Keeps focus in the search box; clicks on the scrollbar, headings or empty space do nothing.
            if (e.target !== inputRef.current) e.preventDefault();
          }}
        >
          <div className="search">
            <Icon name="search" size={18} />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              autoComplete="off"
              aria-expanded="true"
              aria-autocomplete="list"
              aria-controls={listId}
              aria-labelledby={labelId}
              aria-activedescendant={flat.length ? optionId(current) : undefined}
              placeholder={t("search")}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
                if (listRef.current) listRef.current.scrollTop = 0;
              }}
              onKeyDown={onKeyDown}
            />
          </div>
          <ul ref={listRef} id={listId} role="listbox" aria-labelledby={labelId} className="search-list" hidden={flat.length === 0}>
            {groups.map((g) => (
              <Fragment key={g.group ?? ""}>
                {g.group ? (
                  <li role="presentation" className="search-group">
                    {g.group}
                  </li>
                ) : null}
                {g.items.map((o) => {
                  const i = index++;
                  return (
                    <li
                      key={o.value}
                      id={optionId(i)}
                      role="option"
                      aria-selected={o.value === value}
                      className={`search-option${i === current ? " is-active" : ""}`}
                      onMouseMove={() => {
                        if (i !== current) setActive(i);
                      }}
                      onClick={() => choose(o)}
                    >
                      {o.label}
                    </li>
                  );
                })}
              </Fragment>
            ))}
          </ul>
          <p role="status" className="search-empty">
            {flat.length === 0 ? t("noOptions") : null}
          </p>
        </div>
      ) : null}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  );
}
